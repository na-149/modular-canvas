import { logPool } from "./db.js";

/**
 * ログイン試行を 1 行記録する。
 * ログの書き込みに失敗してもログイン処理自体は止めない（エラーは標準出力へ）。
 *
 * @param {import("express").Request} req
 * @param {{ success: boolean, identifier?: string | null, userId?: number | null,
 *           failureReason?: "user_not_found" | "wrong_password" | "invalid_request" | "server_error" }} entry
 */
export function recordLogin(req, { success, identifier = null, userId = null, failureReason = null }) {
  logPool
    .query(
      `INSERT INTO login_logs (success, identifier, user_id, failure_reason, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        success,
        identifier?.slice(0, 255) ?? null,
        userId,
        success ? null : failureReason,
        req.ip ?? null,
        req.get("user-agent")?.slice(0, 512) ?? null,
      ],
    )
    .catch((err) => console.error("[login_logs] 記録に失敗:", err.message));
}
