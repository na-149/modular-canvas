import pg from "pg";

// アプリ本体の DB。例: postgres://canvas:canvas@db:5432/canvas
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ログ用 DB。例: postgres://canvas:canvas@db:5432/canvas_logs
export const logPool = new pg.Pool({ connectionString: process.env.LOG_DATABASE_URL });
