/**
 * アクセス履歴: API へのリクエスト（GET / POST など）を 1 回ごとに
 * ログ用 DB の access_logs に保存する。見方は db/README.md（ビュー「アクセス履歴」）。
 *
 * 誰のリクエストかは、次の順で決める。
 *   1. res.locals.userId（ログイン成功時など、処理の中で分かったとき）
 *   2. Authorization: Bearer <トークン> が正しければ、その中のユーザー番号
 * 保存に失敗しても、リクエストの処理自体は止めない。
 */
import jwt from "jsonwebtoken";
import { DB_TIMEOUT_MS, logPool } from "./db.js";
import { log, readableUrl } from "./logger.js";
import { normalizeIp } from "./loginLog.js";
import { parseUserAgent } from "./userAgent.js";

function userIdFromToken(req, jwtSecret) {
  const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  try {
    const id = Number(jwt.verify(token, jwtSecret).sub);
    return Number.isInteger(id) ? id : null;
  } catch {
    return null; // 期限切れ・改ざんされたトークンは「未ログイン」扱い
  }
}

/** DB に書けないときに、同じエラーを何度もログに出さないための目印 */
let lastFailureLoggedAt = 0;

/** Express 用ミドルウェア。レスポンスを返し終えたら 1 行保存する */
export function accessLogger(jwtSecret) {
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const ms = Number((process.hrtime.bigint() - start) / 1_000_000n);
      const userAgent = req.get("user-agent")?.slice(0, 512) ?? null;
      const { browser, os } = parseUserAgent(userAgent);
      const userId = res.locals.userId ?? userIdFromToken(req, jwtSecret);

      logPool
        .query(
          {
            sql: `INSERT INTO access_logs
                    (method, path, status, duration_ms, user_id, ip, user_agent, browser, os)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            timeout: DB_TIMEOUT_MS,
          },
          [
            req.method.slice(0, 10),
            readableUrl(req.originalUrl).slice(0, 2048),
            res.statusCode,
            ms,
            userId,
            normalizeIp(req.ip),
            userAgent,
            browser,
            os,
          ],
        )
        .catch((err) => {
          // DB が止まっていると全リクエストで失敗するので、ログは 1 分に 1 回まで
          if (Date.now() - lastFailureLoggedAt < 60_000) return;
          lastFailureLoggedAt = Date.now();
          log.error("アクセス履歴をデータベースに保存できませんでした（1 分間は同じ通知を省略します）", err);
        });
    });
    next();
  };
}
