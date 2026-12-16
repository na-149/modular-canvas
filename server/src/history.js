/**
 * AI チャットで作ったウィジェットの履歴（上部バーの「履歴」）。表は db/init/12_widget_history.sql。
 * AI がウィジェットを作るたびに chat.js が recordWidgetHistory で記録する。
 * 同じウィジェットをもう一度作ったときは 1 件のまま、作った時刻と頼んだ文を新しくする（一覧の先頭に来る）。
 *
 *   GET    /api/canvas/history      履歴（新しい順。最大 MAX_HISTORY 件）
 *   DELETE /api/canvas/history/:id  1 件消す
 *   DELETE /api/canvas/history      すべて消す
 *
 * 履歴からキャンバスに置くときは、ふつうの POST /api/canvas/widgets を使う（そこでもう一度確かめる）。
 * ルートは canvas.js の canvasRouter（ログインの確かめが済んだあと）に足す。
 */
import { DB_TIMEOUT_MS, pool } from "./db.js";
import { log } from "./logger.js";
import { widgetKey } from "./widgets.js";

/** 1 人が残せる履歴の数（これを超えたら古いものから消す） */
export const MAX_HISTORY = 100;
/** 頼んだ文として残す長さ（表の prompt 列と合わせる） */
const MAX_PROMPT = 200;

const query = (sql, params) => pool.query({ sql, timeout: DB_TIMEOUT_MS }, params);
const parseJson = (v) => (typeof v === "string" ? JSON.parse(v) : v);

const toHistory = (row) => ({
  id: String(row.id),
  widget: parseJson(row.widget),
  prompt: row.prompt,
  createdAt: new Date(`${row.created_at}Z`.replace(" ", "T")).toISOString(),
});

/**
 * AI が作ったウィジェットを履歴に残す。失敗してもチャットは止めない（ログに残すだけ）。
 * widget は normalizeWidget で確かめたもの。
 */
export async function recordWidgetHistory(userId, widget, prompt) {
  try {
    const text = typeof prompt === "string" ? prompt.trim().replace(/\s+/g, " ").slice(0, MAX_PROMPT) : "";
    await query(
      `INSERT INTO widget_history (user_id, widget, prompt, widget_key) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE prompt = VALUES(prompt), created_at = UTC_TIMESTAMP(3)`,
      [userId, JSON.stringify(widget), text, widgetKey(widget)],
    );
    // 多すぎる分は古いものから消す
    await query(
      `DELETE FROM widget_history WHERE user_id = ? AND id NOT IN (
         SELECT id FROM (SELECT id FROM widget_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?) AS keep
       )`,
      [userId, userId, MAX_HISTORY],
    );
  } catch (err) {
    log.warn(`ウィジェットの履歴を残せませんでした: ユーザー番号 ${userId}（${err.message}）`);
  }
}

/** 履歴の API を router に足す（router はログインを確かめ、req.userId を入れたもの） */
export function addHistoryRoutes(router) {
  router.get("/history", async (req, res, next) => {
    try {
      const [rows] = await query(
        "SELECT id, widget, prompt, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') AS created_at FROM widget_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
        [req.userId, MAX_HISTORY],
      );
      res.json({ history: rows.map(toHistory) });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/history/:id", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).json({ code: "not_found", message: "履歴が見つかりません" });
    try {
      const [result] = await query("DELETE FROM widget_history WHERE id = ? AND user_id = ?", [id, req.userId]);
      if (result.affectedRows === 0) return res.status(404).json({ code: "not_found", message: "履歴が見つかりません" });
      log.info(`ウィジェットの履歴を 1 件消しました: ユーザー番号 ${req.userId}`);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.delete("/history", async (req, res, next) => {
    try {
      const [result] = await query("DELETE FROM widget_history WHERE user_id = ?", [req.userId]);
      log.info(`ウィジェットの履歴をすべて消しました: ユーザー番号 ${req.userId}（${result.affectedRows} 件）`);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });
}
