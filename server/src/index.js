import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { logPool, pool } from "./db.js";
import { recordLogin } from "./loginLog.js";

const app = express();
app.use(express.json());

// Vite の開発サーバー経由のとき、元のクライアント IP を X-Forwarded-For から取る。
// 信頼するのはプライベートアドレスのプロキシだけ（Docker ネットワーク内の frontend など）。
app.set("trust proxy", process.env.TRUST_PROXY ?? "loopback, uniquelocal");

const PORT = Number(process.env.PORT ?? 3000);
const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-me";

// 疎通確認（アプリ DB とログ DB の両方に届くか）
app.get("/api/health", async (_req, res) => {
  const check = (p) => p.query("SELECT 1").then(() => "ok", () => "unreachable");
  const [db, logDb] = await Promise.all([check(pool), check(logPool)]);
  const ok = db === "ok" && logDb === "ok";
  res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "ng", db, logDb });
});

// フロントの src/api/auth.ts の LoginRequest / LoginResponse に対応
app.post("/api/auth/login", async (req, res) => {
  const { identifier, password } = req.body ?? {};
  if (typeof identifier !== "string" || typeof password !== "string") {
    recordLogin(req, {
      success: false,
      identifier: typeof identifier === "string" ? identifier.trim().toLowerCase() : null,
      failureReason: "invalid_request",
    });
    return res.status(400).json({ message: "identifier と password は必須です" });
  }

  const id = identifier.trim().toLowerCase();
  try {
    const { rows } = await pool.query(
      `SELECT id, name, email, password_hash
         FROM users
        WHERE lower(username) = $1 OR lower(email) = $1
        LIMIT 1`,
      [id],
    );
    const user = rows[0];
    if (!user) {
      recordLogin(req, { success: false, identifier: id, failureReason: "user_not_found" });
      return res.status(401).json({ message: "認証に失敗しました" });
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      recordLogin(req, { success: false, identifier: id, userId: user.id, failureReason: "wrong_password" });
      return res.status(401).json({ message: "認証に失敗しました" });
    }

    recordLogin(req, { success: true, identifier: id, userId: user.id });
    const token = jwt.sign({ sub: String(user.id) }, JWT_SECRET, { expiresIn: "1h" });
    res.json({
      token,
      user: { id: String(user.id), name: user.name, email: user.email },
    });
  } catch (err) {
    console.error(err);
    recordLogin(req, { success: false, identifier: id, failureReason: "server_error" });
    res.status(500).json({ message: "サーバーエラー" });
  }
});

app.listen(PORT, () => console.log(`API server listening on :${PORT}`));
