import pg from "pg";
import { log } from "./logger.js";

// アプリ本体の DB。例: postgres://canvas:canvas@db:5432/canvas
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ログ用 DB。例: postgres://canvas:canvas@db:5432/canvas_logs
export const logPool = new pg.Pool({ connectionString: process.env.LOG_DATABASE_URL });

// 待機中の接続が切れたとき（DB の再起動など）。放っておくとプロセスが落ちるので記録だけする
pool.on("error", (err) => log.error("データベース（アプリ用）との接続が切れました", err));
logPool.on("error", (err) => log.error("データベース（ログ用）との接続が切れました", err));

/** 起動時に両方の DB へつながるか確かめて、結果をログに出す */
export async function checkDatabases() {
  for (const [label, p] of [
    ["アプリ用", pool],
    ["ログ用", logPool],
  ]) {
    try {
      const { rows } = await p.query("SELECT current_database() AS name");
      log.info(`データベース（${label}: ${rows[0].name}）に接続しました`);
    } catch (err) {
      log.error(`データベース（${label}）に接続できません`, err);
    }
  }
}
