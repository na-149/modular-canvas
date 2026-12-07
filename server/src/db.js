import pg from "pg";

// DATABASE_URL 例: postgres://canvas:canvas@db:5432/canvas
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
