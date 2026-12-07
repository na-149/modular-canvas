import { logPool } from "./db.js";
import { parseUserAgent } from "./userAgent.js";

/** "::ffff:192.168.0.1" のような表記を "192.168.0.1" にそろえる */
const normalizeIp = (ip) => (ip?.startsWith("::ffff:") ? ip.slice(7) : ip) ?? null;

/**
 * ログイン試行を 1 行記録する。
 * ログの書き込みに失敗してもログイン処理自体は止めない（エラーは標準出力へ）。
 *
 * @param {import("express").Request} req
 * @param {{ success: boolean, identifier?: string | null,
 *           user?: { id: number, name: string } | null,
 *           failureReason?: "user_not_found" | "wrong_password" | "invalid_request" | "server_error" }} entry
 */
export function recordLogin(req, { success, identifier = null, user = null, failureReason = null }) {
  const userAgent = req.get("user-agent")?.slice(0, 512) ?? null;
  const { browser, os } = parseUserAgent(userAgent);

  logPool
    .query(
      `INSERT INTO login_logs
         (success, identifier, user_id, user_name, failure_reason, ip, user_agent, browser, os)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        success,
        identifier?.slice(0, 255) ?? null,
        user?.id ?? null,
        user?.name ?? null,
        success ? null : failureReason,
        normalizeIp(req.ip),
        userAgent,
        browser,
        os,
      ],
    )
    .catch((err) => console.error("[login_logs] 記録に失敗:", err.message));
}
