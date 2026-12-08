import { DB_TIMEOUT_MS, logPool } from "./db.js";
import { log } from "./logger.js";
import { parseUserAgent } from "./userAgent.js";

/** "::ffff:192.168.0.1" のような表記を "192.168.0.1" にそろえる */
const normalizeIp = (ip) => (ip?.startsWith("::ffff:") ? ip.slice(7) : ip) ?? null;

/** 失敗理由の日本語（db/init/02_logs.sql のビュー「ログイン履歴」と同じ言い回し） */
const REASON_TEXT = {
  wrong_password: "パスワードが違います",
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
 *           failureReason?: "user_not_found" | "wrong_password" | "invalid_request" | "server_error" }} entry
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
    .catch((err) => log.error("ログイン履歴をデータベースに保存できませんでした", err));
}
