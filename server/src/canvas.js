/**
 * キャンバスに置いたウィジェット（/api/canvas/...）。表は db/init/06_canvas_widgets.sql。
 *
 *   GET    /api/canvas/widgets       自分のキャンバスのウィジェット（奥から手前の順）
 *   POST   /api/canvas/widgets       置く        { widget, state?, x, y }
 *   PATCH  /api/canvas/widgets/:id   動かす・中身や設定を保存する { x?, y?, front?, state?, widget? }（front: true で一番手前へ。widget は設定を変えたウィジェット）
 *   DELETE /api/canvas/widgets/:id   取り除く
 *
 *   GET    /api/canvas/favorites     お気に入りに登録したウィジェット（新しい順）
 *   POST   /api/canvas/favorites     登録する { widget, state? }（同じウィジェットはもう一度登録しても 1 つのまま）
 *   DELETE /api/canvas/favorites/:id 登録を外す
 *
 * どれも「Authorization: Bearer <ログイン時のトークン>」が必要。自分のウィジェットにしか触れない。
 */
import { createHash } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { DB_TIMEOUT_MS, pool } from "./db.js";
import { log } from "./logger.js";
import { isAdminKind, normalizeClientWidget, normalizeWidgetState } from "./widgets.js";
import { userIsAdmin } from "./admin.js";

/** サイト管理ウィジェットなら、今も管理者かを DB で確かめる（それ以外は確かめずに通す） */
const allowedKind = async (req) => !isAdminKind(req.body?.widget?.kind) || (await userIsAdmin(req.userId));

/** 1 人が置けるウィジェットの数 */
const MAX_WIDGETS = 50;
/** 位置の上限（px）。キャンバスの外へ飛んでいかないように */
const MAX_POSITION = 20000;
/** 1 人が登録できるお気に入りの数 */
const MAX_FAVORITES = 100;

/** キーの順番をそろえた JSON（同じウィジェットなら同じ文字列になる） */
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const widgetKey = (widget) => createHash("sha256").update(stableJson(widget)).digest("hex");

const query = (sql, params) => pool.query({ sql, timeout: DB_TIMEOUT_MS }, params);

const clampPosition = (v) => Math.min(MAX_POSITION, Math.max(0, Math.round(v)));
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);

/** mysql2 は JSON 列を読み込み済みの値で返すが、文字列で来る設定でも動くようにする */
const parseJson = (v) => (typeof v === "string" ? JSON.parse(v) : v);

const toClient = (row) => ({
  id: String(row.id),
  widget: parseJson(row.widget),
  state: parseJson(row.state),
  x: row.x,
  y: row.y,
  z: row.z,
});

const toFavorite = (row) => ({ id: String(row.id), widget: parseJson(row.widget), state: parseJson(row.state) });

export function canvasRouter(jwtSecret) {
  const router = express.Router();

  // ログイン中のユーザーだけを通す
  router.use((req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    try {
      const payload = jwt.verify(token ?? "", jwtSecret);
      if (payload.purpose) throw new Error("not a login token"); // 本人確認用のトークンでは使えない
      req.userId = Number(payload.sub);
      next();
    } catch {
      res.status(401).json({ code: "login_required", message: "ログインし直してください" });
    }
  });

  router.get("/widgets", async (req, res, next) => {
    try {
      const [rows] = await query(
        "SELECT id, widget, state, x, y, z FROM canvas_widgets WHERE user_id = ? ORDER BY z, id",
        [req.userId],
      );
      res.json({ widgets: rows.map(toClient) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/widgets", async (req, res, next) => {
    if (!(await allowedKind(req))) return res.status(403).json({ code: "admin_only", message: "管理者だけが置けるウィジェットです" });
    const widget = normalizeClientWidget(req.body?.widget, { admin: true });
    if (!widget) return res.status(400).json({ code: "invalid_widget", message: "ウィジェットの形が正しくありません" });
    const state = req.body.state === undefined ? null : normalizeWidgetState(widget.kind, req.body.state);
    if (state === undefined) return res.status(400).json({ code: "invalid_state", message: "ウィジェットの中身が正しくありません" });
    const x = clampPosition(isNumber(req.body.x) ? req.body.x : 0);
    const y = clampPosition(isNumber(req.body.y) ? req.body.y : 0);

    try {
      const [[{ count, maxZ }]] = await query(
        "SELECT COUNT(*) AS count, COALESCE(MAX(z), 0) AS maxZ FROM canvas_widgets WHERE user_id = ?",
        [req.userId],
      );
      if (count >= MAX_WIDGETS) {
        return res.status(409).json({ code: "too_many_widgets", message: `キャンバスに置けるのは ${MAX_WIDGETS} 個までです` });
      }
      const z = Number(maxZ) + 1;
      const [result] = await query(
        "INSERT INTO canvas_widgets (user_id, widget, state, x, y, z) VALUES (?, ?, ?, ?, ?, ?)",
        [req.userId, JSON.stringify(widget), state === null ? null : JSON.stringify(state), x, y, z],
      );
      log.info(`キャンバスにウィジェットを置きました: ユーザー番号 ${req.userId}（${widget.kind}「${widget.title}」）`);
      res.status(201).json({ widget: { id: String(result.insertId), widget, state, x, y, z } });
    } catch (err) {
      // ユーザーが消されていた（外部キーの制約）
      if (err.code === "ER_NO_REFERENCED_ROW_2") return res.status(401).json({ code: "login_required", message: "ログインし直してください" });
      next(err);
    }
  });

  router.patch("/widgets/:id", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ code: "not_found", message: "ウィジェットが見つかりません" });
    const body = req.body ?? {};

    try {
      const [[row]] = await query("SELECT widget FROM canvas_widgets WHERE id = ? AND user_id = ?", [id, req.userId]);
      if (!row) return res.status(404).json({ code: "not_found", message: "ウィジェットが見つかりません" });

      const current = parseJson(row.widget);
      const sets = [];
      const params = [];
      if (body.widget !== undefined) {
        // 設定の変更。種類は変えられない。管理ウィジェットは今も管理者のときだけ
        if (body.widget?.kind !== current.kind) {
          return res.status(400).json({ code: "invalid_widget", message: "ウィジェットの種類は変えられません" });
        }
        if (isAdminKind(current.kind) && !(await userIsAdmin(req.userId))) {
          return res.status(403).json({ code: "admin_only", message: "管理者だけが変更できるウィジェットです" });
        }
        const widget = normalizeClientWidget(body.widget, { admin: true });
        if (!widget) return res.status(400).json({ code: "invalid_widget", message: "ウィジェットの形が正しくありません" });
        // AI が書いた HTML は設定では変えられない
        if (widget.kind === "custom") widget.html = current.html;
        sets.push("widget = ?");
        params.push(JSON.stringify(widget));
      }
      if (isNumber(body.x)) {
        sets.push("x = ?");
        params.push(clampPosition(body.x));
      }
      if (isNumber(body.y)) {
        sets.push("y = ?");
        params.push(clampPosition(body.y));
      }
      if (body.state !== undefined) {
        const state = normalizeWidgetState(current.kind, body.state);
        if (state === undefined) return res.status(400).json({ code: "invalid_state", message: "ウィジェットの中身が正しくありません" });
        sets.push("state = ?");
        params.push(state === null ? null : JSON.stringify(state));
      }
      if (body.front === true) {
        // 同じ表を読みながら更新できないので、先に一番手前の値を読む
        const [[{ maxZ }]] = await query("SELECT COALESCE(MAX(z), 0) AS maxZ FROM canvas_widgets WHERE user_id = ?", [req.userId]);
        sets.push("z = ?");
        params.push(Number(maxZ) + 1);
      }
      if (sets.length === 0) return res.status(400).json({ code: "nothing_to_update", message: "変更する内容がありません" });

      sets.push("updated_at = UTC_TIMESTAMP(3)");
      await query(`UPDATE canvas_widgets SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`, [...params, id, req.userId]);
      const [[updated]] = await query("SELECT id, widget, state, x, y, z FROM canvas_widgets WHERE id = ?", [id]);
      res.json({ widget: toClient(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/widgets/:id", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ code: "not_found", message: "ウィジェットが見つかりません" });
    try {
      const [result] = await query("DELETE FROM canvas_widgets WHERE id = ? AND user_id = ?", [id, req.userId]);
      if (result.affectedRows === 0) return res.status(404).json({ code: "not_found", message: "ウィジェットが見つかりません" });
      log.info(`キャンバスからウィジェットを取り除きました: ユーザー番号 ${req.userId}`);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get("/favorites", async (req, res, next) => {
    try {
      const [rows] = await query(
        "SELECT id, widget, state FROM widget_favorites WHERE user_id = ? ORDER BY created_at DESC, id DESC",
        [req.userId],
      );
      res.json({ favorites: rows.map(toFavorite) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/favorites", async (req, res, next) => {
    if (!(await allowedKind(req))) return res.status(403).json({ code: "admin_only", message: "管理者だけが登録できるウィジェットです" });
    const widget = normalizeClientWidget(req.body?.widget, { admin: true });
    if (!widget) return res.status(400).json({ code: "invalid_widget", message: "ウィジェットの形が正しくありません" });
    const state = req.body.state == null ? null : normalizeWidgetState(widget.kind, req.body.state);
    if (state === undefined) return res.status(400).json({ code: "invalid_state", message: "ウィジェットの中身が正しくありません" });
    const key = widgetKey(widget);

    try {
      // もう登録してあれば、それを返す
      const [[existing]] = await query("SELECT id, widget, state FROM widget_favorites WHERE user_id = ? AND widget_key = ?", [
        req.userId,
        key,
      ]);
      if (existing) return res.json({ favorite: toFavorite(existing) });

      const [[{ count }]] = await query("SELECT COUNT(*) AS count FROM widget_favorites WHERE user_id = ?", [req.userId]);
      if (count >= MAX_FAVORITES) {
        return res.status(409).json({ code: "too_many_favorites", message: `お気に入りは ${MAX_FAVORITES} 個までです` });
      }
      const [result] = await query("INSERT INTO widget_favorites (user_id, widget, state, widget_key) VALUES (?, ?, ?, ?)", [
        req.userId,
        JSON.stringify(widget),
        state === null ? null : JSON.stringify(state),
        key,
      ]);
      log.info(`ウィジェットをお気に入りに登録しました: ユーザー番号 ${req.userId}（${widget.kind}「${widget.title}」）`);
      res.status(201).json({ favorite: { id: String(result.insertId), widget, state } });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") {
        // 同時に 2 回押された
        const [[row]] = await query("SELECT id, widget, state FROM widget_favorites WHERE user_id = ? AND widget_key = ?", [req.userId, key]);
        if (row) return res.json({ favorite: toFavorite(row) });
      }
      if (err.code === "ER_NO_REFERENCED_ROW_2") return res.status(401).json({ code: "login_required", message: "ログインし直してください" });
      next(err);
    }
  });

  router.delete("/favorites/:id", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ code: "not_found", message: "お気に入りが見つかりません" });
    try {
      const [result] = await query("DELETE FROM widget_favorites WHERE id = ? AND user_id = ?", [id, req.userId]);
      if (result.affectedRows === 0) return res.status(404).json({ code: "not_found", message: "お気に入りが見つかりません" });
      log.info(`お気に入りの登録を外しました: ユーザー番号 ${req.userId}`);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
