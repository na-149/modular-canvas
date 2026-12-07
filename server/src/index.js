import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { pool } from "./db.js";

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT ?? 3000);
const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-me";

// 疎通確認（DB まで届くか）
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", db: "ok" });
  } catch (err) {
    console.error(err);
    res.status(503).json({ status: "ng", db: "unreachable" });
  }
});

// フロントの src/api/auth.ts の LoginRequest / LoginResponse に対応
app.post("/api/auth/login", async (req, res) => {
  const { identifier, password } = req.body ?? {};
  if (typeof identifier !== "string" || typeof password !== "string") {
    return res.status(400).json({ message: "identifier と password は必須です" });
  }

  try {
    const id = identifier.trim().toLowerCase();
    const { rows } = await pool.query(
      `SELECT id, name, email, password_hash
         FROM users
        WHERE lower(username) = $1 OR lower(email) = $1
        LIMIT 1`,
      [id],
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ message: "認証に失敗しました" });
    }

    const token = jwt.sign({ sub: String(user.id) }, JWT_SECRET, { expiresIn: "1h" });
    res.json({
      token,
      user: { id: String(user.id), name: user.name, email: user.email },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "サーバーエラー" });
  }
});

app.listen(PORT, () => console.log(`API server listening on :${PORT}`));
