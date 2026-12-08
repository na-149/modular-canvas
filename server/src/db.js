import mysql from "mysql2/promise";
import { log } from "./logger.js";

const options = {
  connectionLimit: 10,
  enableKeepAlive: true,
  charset: "utf8mb4",
  timezone: "Z", // DB には UTC で保存する
  // MySQL 8.4 の標準のログイン方式（caching_sha2_password）で、初回だけサーバーの公開鍵を受け取る。
  // Docker の内部ネットワークだけで通信する開発用の設定。本番では TLS（ssl オプション）で接続すること
  allowPublicKeyRetrieval: true,
};

// アプリ本体の DB。例: mysql://canvas:canvas@db:3306/canvas
export const pool = mysql.createPool({ uri: process.env.DATABASE_URL, ...options });

// ログ用 DB。例: mysql://canvas:canvas@db:3306/canvas_logs
export const logPool = mysql.createPool({ uri: process.env.LOG_DATABASE_URL, ...options });

/** 起動時に両方の DB へつながるか確かめて、結果をログに出す */
export async function checkDatabases() {
  for (const [label, p] of [
    ["アプリ用", pool],
    ["ログ用", logPool],
  ]) {
    try {
      const [rows] = await p.query("SELECT DATABASE() AS name");
      log.info(`データベース（${label}: ${rows[0].name}）に接続しました`);
    } catch (err) {
      log.error(`データベース（${label}）に接続できません`, err);
    }
  }
}
