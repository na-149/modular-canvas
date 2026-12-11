/**
 * キャンバスに置いたウィジェットと、キャンバスのシート（/api/canvas/...）。
 * 表は db/init/06_canvas_widgets.sql・10_canvas_sheets.sql。
 *
 *   GET    /api/canvas/sheets        自分のシート（タブの並び順）。1 枚もなければ defaultName の名前で 1 枚作る
 *   POST   /api/canvas/sheets        シートを足す { name }（右端に足す）
 *   PATCH  /api/canvas/sheets/:id    名前を変える { name }
 *   DELETE /api/canvas/sheets/:id    シートを消す（中のウィジェットも消える。最後の 1 枚は消せない）
 *
 *   GET    /api/canvas/widgets?sheet=<シートの番号>  そのシートのウィジェット（奥から手前の順）
 *   POST   /api/canvas/widgets       置く        { sheetId, widget, state?, x, y, w?, h? }
 *   （x・y はシートの原点からの位置。キャンバスは果てがないので、マイナスにもなる）
 *   PATCH  /api/canvas/widgets/:id   動かす・大きさを変える・中身や設定を保存する・別のシートへ移す { x?, y?, w?, h?, front?, state?, widget?, sheetId? }
 *                                    （front: true で一番手前へ。widget は設定を変えたウィジェット。w・h は null で既定の大きさに戻す）
 *   DELETE /api/canvas/widgets/:id   取り除く
 *   POST   /api/canvas/widgets/combine    まとめる { sourceId, targetId, title? }（source を target に入れて 1 枚にする）
 *   POST   /api/canvas/widgets/:id/split  まとめたものを分ける（1 つずつのウィジェットに戻す）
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
import { GROUP_KIND, MAX_GROUP_ITEMS, minWidgetSize, needsAdmin, normalizeClientWidget, normalizeWidgetState } from "./widgets.js";
import { userIsAdmin } from "./admin.js";

/** サイト管理ウィジェットなら、今も管理者かを DB で確かめる（それ以外は確かめずに通す） */
const allowedKind = async (req) => !needsAdmin(req.body?.widget) || (await userIsAdmin(req.userId));

/** 1 枚のシートに置けるウィジェットの数 */
const MAX_WIDGETS = 50;
/** 1 人が持てるシートの数・名前の長さ */
const MAX_SHEETS = 20;
const MAX_SHEET_NAME = 40;
/** 位置の上限（px。プラスにもマイナスにも）。果てのないキャンバスでも、数がおかしくならないように */
const MAX_POSITION = 1_000_000;
/** ふちをドラッグして変えられる大きさ（px）。小さくできる限界は種類ごと（widgets.js の minWidgetSize） */
const MAX_SIZE = 2000;
/** 大きさ。数なら範囲に収め、null は「既定の大きさ」。それ以外は undefined（変えない） */
const readSize = (v, min) => (v === null ? null : isNumber(v) ? Math.min(MAX_SIZE, Math.max(min, Math.round(v))) : undefined);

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

const clampPosition = (v) => Math.min(MAX_POSITION, Math.max(-MAX_POSITION, Math.round(v)));
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);

/** mysql2 は JSON 列を読み込み済みの値で返すが、文字列で来る設定でも動くようにする */
const parseJson = (v) => (typeof v === "string" ? JSON.parse(v) : v);

const toClient = (row) => ({
  id: String(row.id),
  sheetId: String(row.sheet_id),
  widget: parseJson(row.widget),
  state: parseJson(row.state),
  x: row.x,
  y: row.y,
  w: row.w ?? null,
  h: row.h ?? null,
  z: row.z,
});

/** 分けたときに横に並べる間隔（px）。幅は画面（Canvas.css の .canvas__item）と合わせる */
const SPLIT_GAP = 16;
const widgetWidth = (widget) => (widget.kind === "admin_logs" || widget.kind === "admin_logins" ? 420 : widget.kind === "custom" ? 360 : 300);

/** 画面に返すエラー（status と code を持つ） */
function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/** 1 つの接続でまとめて変更する（途中で失敗したら全部取り消す） */
async function inTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/** 行のウィジェットを、中身の並び（まとめたものはその中身、ほかは自分 1 つ）にする */
function partsOf(row) {
  const widget = parseJson(row.widget);
  const state = parseJson(row.state);
  if (widget.kind === GROUP_KIND) {
    return { items: widget.items, parts: widget.items.map((_, i) => state?.parts?.[i] ?? null) };
  }
  return { items: [widget], parts: [state ?? null] };
}

/** まとめたウィジェットの設定を変えるとき、中の種類と並びが同じか（ほかの種類はいつも true） */
function sameParts(a, b) {
  if (b.kind !== GROUP_KIND) return true;
  return Array.isArray(a?.items) && a.items.length === b.items.length && a.items.every((item, i) => item?.kind === b.items[i].kind);
}

const toSheet = (row) => ({ id: String(row.id), name: row.name });
const sheetName = (v) => (typeof v === "string" ? v.trim().slice(0, MAX_SHEET_NAME) : "");

/** 自分のシートか確かめて、その番号を返す（違えば null） */
async function ownSheet(userId, sheetId) {
  const id = Number(sheetId);
  if (!Number.isSafeInteger(id)) return null;
  const [[row]] = await query("SELECT id FROM canvas_sheets WHERE id = ? AND user_id = ?", [id, userId]);
  return row ? id : null;
}

/** そのシートに、あと count 個置けるか */
async function sheetHasRoom(conn, sheetId, count = 1) {
  const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM canvas_widgets WHERE sheet_id = ?", [sheetId]);
  return Number(n) + count <= MAX_WIDGETS;
}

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

  /* ---------- シート ---------- */

  router.get("/sheets", async (req, res, next) => {
    try {
      let [rows] = await query("SELECT id, name FROM canvas_sheets WHERE user_id = ? ORDER BY position, id", [req.userId]);
      if (rows.length === 0) {
        // はじめて使うときは 1 枚作る（名前は画面の言語に合わせて画面から受け取る）
        const name = sheetName(req.query.defaultName) || "シート1";
        await query("INSERT INTO canvas_sheets (user_id, name, position) VALUES (?, ?, 0)", [req.userId, name]);
        [rows] = await query("SELECT id, name FROM canvas_sheets WHERE user_id = ? ORDER BY position, id", [req.userId]);
      }
      res.json({ sheets: rows.map(toSheet) });
    } catch (err) {
      if (err.code === "ER_NO_REFERENCED_ROW_2") return res.status(401).json({ code: "login_required", message: "ログインし直してください" });
      next(err);
    }
  });

  router.post("/sheets", async (req, res, next) => {
    const name = sheetName(req.body?.name);
    if (!name) return res.status(400).json({ code: "invalid_name", message: "シートの名前を入れてください" });
    try {
      const [[{ count, maxPos }]] = await query(
        "SELECT COUNT(*) AS count, COALESCE(MAX(position), 0) AS maxPos FROM canvas_sheets WHERE user_id = ?",
        [req.userId],
      );
      if (count >= MAX_SHEETS) return res.status(409).json({ code: "too_many_sheets", message: `シートは ${MAX_SHEETS} 枚までです` });
      const [result] = await query("INSERT INTO canvas_sheets (user_id, name, position) VALUES (?, ?, ?)", [req.userId, name, Number(maxPos) + 1]);
      log.info(`キャンバスのシートを足しました: ユーザー番号 ${req.userId}（「${name}」）`);
      res.status(201).json({ sheet: { id: String(result.insertId), name } });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/sheets/:id", async (req, res, next) => {
    const name = sheetName(req.body?.name);
    if (!name) return res.status(400).json({ code: "invalid_name", message: "シートの名前を入れてください" });
    try {
      const [result] = await query("UPDATE canvas_sheets SET name = ? WHERE id = ? AND user_id = ?", [name, Number(req.params.id), req.userId]);
      if (result.affectedRows === 0) return res.status(404).json({ code: "not_found", message: "シートが見つかりません" });
      res.json({ sheet: { id: String(req.params.id), name } });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/sheets/:id", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ code: "not_found", message: "シートが見つかりません" });
    try {
      await inTransaction(async (conn) => {
        const [rows] = await conn.query({ sql: "SELECT id FROM canvas_sheets WHERE user_id = ? FOR UPDATE", timeout: DB_TIMEOUT_MS }, [req.userId]);
        if (!rows.some((r) => Number(r.id) === id)) throw httpError(404, "not_found", "シートが見つかりません");
        if (rows.length <= 1) throw httpError(409, "last_sheet", "最後のシートは消せません");
        await conn.query("DELETE FROM canvas_sheets WHERE id = ?", [id]); // ウィジェットも一緒に消える（外部キー）
      });
      log.info(`キャンバスのシートを消しました: ユーザー番号 ${req.userId}`);
      res.status(204).end();
    } catch (err) {
      if (err.status) return res.status(err.status).json({ code: err.code, message: err.message });
      next(err);
    }
  });

  /* ---------- ウィジェット ---------- */

  router.get("/widgets", async (req, res, next) => {
    try {
      const sheetId = await ownSheet(req.userId, req.query.sheet);
      if (!sheetId) return res.status(404).json({ code: "sheet_not_found", message: "シートが見つかりません" });
      const [rows] = await query(
        "SELECT id, sheet_id, widget, state, x, y, w, h, z FROM canvas_widgets WHERE sheet_id = ? ORDER BY z, id",
        [sheetId],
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
    const state = req.body.state === undefined ? null : normalizeWidgetState(widget.kind, req.body.state, widget);
    if (state === undefined) return res.status(400).json({ code: "invalid_state", message: "ウィジェットの中身が正しくありません" });
    const x = clampPosition(isNumber(req.body.x) ? req.body.x : 0);
    const y = clampPosition(isNumber(req.body.y) ? req.body.y : 0);
    const min = minWidgetSize(widget);
    const w = readSize(req.body.w, min.w) ?? null;
    const h = readSize(req.body.h, min.h) ?? null;

    try {
      const sheetId = await ownSheet(req.userId, req.body.sheetId);
      if (!sheetId) return res.status(404).json({ code: "sheet_not_found", message: "シートが見つかりません" });
      const [[{ count, maxZ }]] = await query(
        "SELECT COUNT(*) AS count, COALESCE(MAX(z), 0) AS maxZ FROM canvas_widgets WHERE sheet_id = ?",
        [sheetId],
      );
      if (count >= MAX_WIDGETS) {
        return res.status(409).json({ code: "too_many_widgets", message: `1 枚のシートに置けるのは ${MAX_WIDGETS} 個までです` });
      }
      const z = Number(maxZ) + 1;
      const [result] = await query(
        "INSERT INTO canvas_widgets (user_id, sheet_id, widget, state, x, y, w, h, z) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [req.userId, sheetId, JSON.stringify(widget), state === null ? null : JSON.stringify(state), x, y, w, h, z],
      );
      log.info(`キャンバスにウィジェットを置きました: ユーザー番号 ${req.userId}（${widget.kind}「${widget.title}」）`);
      res.status(201).json({ widget: { id: String(result.insertId), sheetId: String(sheetId), widget, state, x, y, w, h, z } });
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
      const [[row]] = await query("SELECT widget, sheet_id FROM canvas_widgets WHERE id = ? AND user_id = ?", [id, req.userId]);
      if (!row) return res.status(404).json({ code: "not_found", message: "ウィジェットが見つかりません" });

      const current = parseJson(row.widget);
      let next = current; // 中身を確かめるときに使う、変更後のウィジェット
      const sets = [];
      const params = [];
      if (body.widget !== undefined) {
        // 設定の変更。種類は変えられない（まとめたものは、中の種類と並びも）。管理ウィジェットは今も管理者のときだけ
        if (body.widget?.kind !== current.kind || !sameParts(body.widget, current)) {
          return res.status(400).json({ code: "invalid_widget", message: "ウィジェットの種類は変えられません" });
        }
        if (needsAdmin(current) && !(await userIsAdmin(req.userId))) {
          return res.status(403).json({ code: "admin_only", message: "管理者だけが変更できるウィジェットです" });
        }
        const widget = normalizeClientWidget(body.widget, { admin: true });
        if (!widget) return res.status(400).json({ code: "invalid_widget", message: "ウィジェットの形が正しくありません" });
        // AI が書いた HTML と、それが読むウィジェット（sources）は設定では変えられない
        const keepCustom = (item, before) => {
          if (item.kind !== "custom") return;
          item.html = before.html;
          if (before.sources) item.sources = before.sources;
          else delete item.sources;
        };
        if (widget.kind === "custom") keepCustom(widget, current);
        if (widget.kind === GROUP_KIND) widget.items.forEach((item, i) => keepCustom(item, current.items[i]));
        next = widget;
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
      const min = minWidgetSize(next);
      for (const key of ["w", "h"]) {
        const size = readSize(body[key], min[key]);
        if (size === undefined) continue;
        sets.push(`${key} = ?`);
        params.push(size);
      }
      if (body.state !== undefined) {
        const state = normalizeWidgetState(next.kind, body.state, next);
        if (state === undefined) return res.status(400).json({ code: "invalid_state", message: "ウィジェットの中身が正しくありません" });
        sets.push("state = ?");
        params.push(state === null ? null : JSON.stringify(state));
      }
      // 別のシートへ移す（移した先では一番手前に置く）
      let sheetId = Number(row.sheet_id);
      if (body.sheetId !== undefined && String(body.sheetId) !== String(row.sheet_id)) {
        const target = await ownSheet(req.userId, body.sheetId);
        if (!target) return res.status(404).json({ code: "sheet_not_found", message: "シートが見つかりません" });
        if (!(await sheetHasRoom(pool, target))) {
          return res.status(409).json({ code: "too_many_widgets", message: `1 枚のシートに置けるのは ${MAX_WIDGETS} 個までです` });
        }
        sheetId = target;
        sets.push("sheet_id = ?");
        params.push(target);
      }
      if (body.front === true || sheetId !== Number(row.sheet_id)) {
        // 同じ表を読みながら更新できないので、先に一番手前の値を読む
        const [[{ maxZ }]] = await query("SELECT COALESCE(MAX(z), 0) AS maxZ FROM canvas_widgets WHERE sheet_id = ?", [sheetId]);
        sets.push("z = ?");
        params.push(Number(maxZ) + 1);
      }
      if (sets.length === 0) return res.status(400).json({ code: "nothing_to_update", message: "変更する内容がありません" });

      sets.push("updated_at = UTC_TIMESTAMP(3)");
      await query(`UPDATE canvas_widgets SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`, [...params, id, req.userId]);
      const [[updated]] = await query("SELECT id, sheet_id, widget, state, x, y, w, h, z FROM canvas_widgets WHERE id = ?", [id]);
      res.json({ widget: toClient(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/widgets/combine", async (req, res, next) => {
    const sourceId = Number(req.body?.sourceId);
    const targetId = Number(req.body?.targetId);
    if (!Number.isSafeInteger(sourceId) || !Number.isSafeInteger(targetId) || sourceId === targetId) {
      return res.status(400).json({ code: "invalid_widget", message: "まとめるウィジェットが正しくありません" });
    }
    try {
      const updated = await inTransaction(async (conn) => {
        const [rows] = await conn.query({
          sql: "SELECT id, sheet_id, widget, state FROM canvas_widgets WHERE user_id = ? AND id IN (?, ?) FOR UPDATE",
          timeout: DB_TIMEOUT_MS,
        }, [req.userId, sourceId, targetId]);
        const source = rows.find((r) => Number(r.id) === sourceId);
        const target = rows.find((r) => Number(r.id) === targetId);
        if (!source || !target) throw httpError(404, "not_found", "ウィジェットが見つかりません");
        if (String(source.sheet_id) !== String(target.sheet_id)) throw httpError(400, "invalid_widget", "同じシートのウィジェットしかまとめられません");

        const a = partsOf(target);
        const b = partsOf(source);
        const items = [...a.items, ...b.items];
        if (items.length > MAX_GROUP_ITEMS) {
          throw httpError(409, "too_many_parts", `まとめられるのは ${MAX_GROUP_ITEMS} 個までです`);
        }
        const targetWidget = parseJson(target.widget);
        const title = targetWidget.kind === GROUP_KIND ? targetWidget.title : req.body?.title;
        const widget = normalizeClientWidget({ kind: GROUP_KIND, title, items }, { admin: true });
        if (!widget) throw httpError(400, "invalid_widget", "ウィジェットの形が正しくありません");
        if (needsAdmin(widget) && !(await userIsAdmin(req.userId))) {
          throw httpError(403, "admin_only", "管理者だけが使えるウィジェットです");
        }
        const state = normalizeWidgetState(GROUP_KIND, { parts: [...a.parts, ...b.parts] }, widget);

        const [[{ maxZ }]] = await conn.query("SELECT COALESCE(MAX(z), 0) AS maxZ FROM canvas_widgets WHERE sheet_id = ?", [target.sheet_id]);
        await conn.query(
          // 中身が変わるので、大きさは既定（中でいちばん大きいものの幅・中身に合わせた高さ）に戻す
          "UPDATE canvas_widgets SET widget = ?, state = ?, w = NULL, h = NULL, z = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
          [JSON.stringify(widget), JSON.stringify(state), Number(maxZ) + 1, targetId],
        );
        await conn.query("DELETE FROM canvas_widgets WHERE id = ?", [sourceId]);
        const [[row]] = await conn.query("SELECT id, sheet_id, widget, state, x, y, w, h, z FROM canvas_widgets WHERE id = ?", [targetId]);
        return row;
      });
      log.info(`ウィジェットをまとめました: ユーザー番号 ${req.userId}`);
      res.json({ widget: toClient(updated) });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ code: err.code, message: err.message });
      next(err);
    }
  });

  router.post("/widgets/:id/split", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ code: "not_found", message: "ウィジェットが見つかりません" });
    try {
      const rows = await inTransaction(async (conn) => {
        const [[group]] = await conn.query({
          sql: "SELECT id, sheet_id, widget, state, x, y FROM canvas_widgets WHERE id = ? AND user_id = ? FOR UPDATE",
          timeout: DB_TIMEOUT_MS,
        }, [id, req.userId]);
        if (!group) throw httpError(404, "not_found", "ウィジェットが見つかりません");
        const { items, parts } = partsOf(group);
        if (parseJson(group.widget).kind !== GROUP_KIND) throw httpError(400, "not_group", "まとめたウィジェットではありません");

        const [[{ count, maxZ }]] = await conn.query(
          "SELECT COUNT(*) AS count, COALESCE(MAX(z), 0) AS maxZ FROM canvas_widgets WHERE sheet_id = ?",
          [group.sheet_id],
        );
        if (count - 1 + items.length > MAX_WIDGETS) {
          throw httpError(409, "too_many_widgets", `1 枚のシートに置けるのは ${MAX_WIDGETS} 個までです`);
        }
        // 1 つ目はまとめていた場所に、残りはその右へ重ならないように並べる
        const toJson = (v) => (v == null ? null : JSON.stringify(v));
        await conn.query("UPDATE canvas_widgets SET widget = ?, state = ?, w = NULL, h = NULL, z = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [
          JSON.stringify(items[0]),
          toJson(parts[0]),
          Number(maxZ) + 1,
          id,
        ]);
        const ids = [id];
        let x = group.x;
        for (let i = 1; i < items.length; i++) {
          x += widgetWidth(items[i - 1]) + SPLIT_GAP;
          const [result] = await conn.query(
            "INSERT INTO canvas_widgets (user_id, sheet_id, widget, state, x, y, z) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [req.userId, group.sheet_id, JSON.stringify(items[i]), toJson(parts[i]), clampPosition(x), group.y, Number(maxZ) + 1 + i],
          );
          ids.push(result.insertId);
        }
        const [placed] = await conn.query("SELECT id, sheet_id, widget, state, x, y, w, h, z FROM canvas_widgets WHERE id IN (?) ORDER BY z, id", [ids]);
        return placed;
      });
      log.info(`まとめたウィジェットを分けました: ユーザー番号 ${req.userId}（${rows.length} 個）`);
      res.json({ widgets: rows.map(toClient) });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ code: err.code, message: err.message });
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
    const state = req.body.state == null ? null : normalizeWidgetState(widget.kind, req.body.state, widget);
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
