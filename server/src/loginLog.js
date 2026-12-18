import { DB_TIMEOUT_MS, logPool } from "./db.js";
import { log } from "./logger.js";
import { parseUserAgent } from "./userAgent.js";

/** "::ffff:192.168.0.1" のような表記を "192.168.0.1" にそろえる */
export const normalizeIp = (ip) => (ip?.startsWith("::ffff:") ? ip.slice(7) : ip) ?? null;

/** 失敗理由の日本語（db/init/02_logs.sql のビュー「ログイン履歴」と同じ言い回し） */
const REASON_TEXT = {
  wrong_password: "パスワードが違います",
  locked: "ロック中のアカウントです",
  user_not_found: "登録されていないユーザーです",
  invalid_request: "IDかパスワードが未入力です",
  server_error: "サーバーの不具合で処理できませんでした",
};

/**
 * ログイン試行を記録する（画面出力に 1 行 + ログ用 DB に 1 行）。
 * ログの書き込みに失敗してもログイン処理自体は止めない。
 *
 * @param {import("express").Request} req
 * @param {{ success: boolean, identifier?: string | null,
 *           user?: { id: number, name: string } | null,
 *           failureReason?: "user_not_found" | "wrong_password" | "locked" | "invalid_request" | "server_error" }} entry
 */
export function recordLogin(req, { success, identifier = null, user = null, failureReason = null }) {
  const userAgent = req.get("user-agent")?.slice(0, 512) ?? null;
  const { browser, os } = parseUserAgent(userAgent);
  const ip = normalizeIp(req.ip);

  const who = `${identifier || "（ID なし）"}${user ? `（${user.name}）` : ""}`;
  const from = [ip, [browser, os].filter(Boolean).join(" / ")].filter(Boolean).join(" ");
  if (success) log.info(`ログイン成功: ${who} ${from}`);
  else log.warn(`ログイン失敗: ${who} ${REASON_TEXT[failureReason] ?? failureReason} ${from}`);

  logPool
    .query(
      {
        sql: `INSERT INTO login_logs
                (success, identifier, user_id, user_name, failure_reason, ip, user_agent, browser, os)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        timeout: DB_TIMEOUT_MS,
      },
      [
        success,
        identifier?.slice(0, 255) ?? null,
        user?.id ?? null,
        user?.name ?? null,
        success ? null : failureReason,
        ip,
        userAgent,
        browser,
        os,
      ],
    )
    // 保存できたら、管理画面へ（ビュー「ログイン履歴」と同じ形で）すぐ知らせる
    .then(async ([result]) => {
      if (loginListeners.size === 0) return;
      const [row] = await fetchLoginHistory({ id: result.insertId });
      if (row) for (const fn of loginListeners) fn(row);
    })
    .catch((err) => log.error("ログイン履歴をデータベースに保存できませんでした", err));
}

const loginListeners = new Set();

/** 新しいログイン記録が保存されるたびに fn(row) を呼ぶ。戻り値の関数で解除 */
export function onLoginRecorded(fn) {
  loginListeners.add(fn);
  return () => loginListeners.delete(fn);
}

/**
 * ログイン履歴を新しい順に読む。表示の言い回しはビュー「ログイン履歴」（db/init/02_logs.sql）に任せ、
 * プログラムで扱いやすい英語のキーに直して返す。
 *
 * @param {{ id?: number, userId?: number, result?: "成功" | "失敗", limit?: number }} [filter]
 */
export async function fetchLoginHistory({ id, userId, result, limit = 200 } = {}) {
  const conditions = [
    ["v.`番号` = ?", id],
    ["l.user_id = ?", userId],
    // 文字列の「成功 / 失敗」で比べると照合順序の違いでエラーになるので、元の列で比べる
    ["l.success = ?", result === undefined ? undefined : result === "成功"],
  ].filter(([, value]) => value !== undefined);
  const where = conditions.map(([sql]) => sql);
  const params = [...conditions.map(([, value]) => value), limit];

  const [rows] = await logPool.query(
    {
      sql: `SELECT v.\`番号\` AS id, v.\`日時（日本時間）\` AS time, v.\`結果\` AS result,
                   v.\`内容\` AS reason, v.\`入力されたID\` AS identifier, l.user_id AS userId,
                   v.\`ユーザー名\` AS userName, v.\`接続元IP\` AS ip, v.\`接続元の種類\` AS network,
                   v.\`ブラウザ\` AS browser, v.\`OS\` AS os
              FROM \`ログイン履歴\` v
              JOIN login_logs l ON l.id = v.\`番号\`
             ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
             ORDER BY v.\`番号\` DESC
             LIMIT ?`,
      timeout: DB_TIMEOUT_MS,
    },
    params,
  );
  return rows;
}
