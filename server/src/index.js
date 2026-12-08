import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { checkDatabases, DB_TIMEOUT_MS, logPool, pool } from "./db.js";
import { log, requestLogger } from "./logger.js";
import { recordLogin } from "./loginLog.js";
import { adminRouter, syncAdminPassword } from "./admin.js";
import { accessLogger } from "./accessLog.js";

const PORT = Number(process.env.PORT ?? 3000);
const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-me";

const app = express();
app.use(requestLogger);
app.use(accessLogger(JWT_SECRET)); // GET / POST などを DB のアクセス履歴に保存
app.use(express.json());

// Vite の開発サーバー経由のとき、元のクライアント IP を X-Forwarded-For から取る。
// 信頼するのはプライベートアドレスのプロキシだけ（Docker ネットワーク内の frontend など）。
app.set("trust proxy", process.env.TRUST_PROXY ?? "loopback, uniquelocal");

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
    const [rows] = await pool.query(
      {
        sql: `SELECT id, name, email, role, password_hash
                FROM users
               WHERE lower(username) = ? OR lower(email) = ?
               LIMIT 1`,
        timeout: DB_TIMEOUT_MS,
      },
      [id, id],
    );
    const user = rows[0];
    if (!user) {
      recordLogin(req, { success: false, identifier: id, failureReason: "user_not_found" });
      return res.status(401).json({ message: "認証に失敗しました" });
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      recordLogin(req, { success: false, identifier: id, user, failureReason: "wrong_password" });
      return res.status(401).json({ message: "認証に失敗しました" });
    }

    recordLogin(req, { success: true, identifier: id, user });
    res.locals.userId = user.id; // アクセス履歴に「誰がログインしたか」を残す
    const token = jwt.sign({ sub: String(user.id) }, JWT_SECRET, { expiresIn: "1h" });
    res.json({
      token,
      user: { id: String(user.id), name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    log.error("ログイン処理中にエラーが発生しました", err);
    recordLogin(req, { success: false, identifier: id, failureReason: "server_error" });
    res.status(500).json({ message: "サーバーエラー" });
  }
});

// 管理画面用（管理者だけ）。中身は admin.js
app.use("/api/admin", adminRouter(JWT_SECRET));

// 送られてきた JSON が壊れている等、ルートに届く前のエラー
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === "entity.parse.failed") {
    log.warn("送られてきたデータを JSON として読めませんでした", err);
    return res.status(400).json({ message: "リクエストの形式が正しくありません" });
  }
  log.error("リクエストの処理中に想定外のエラーが発生しました", err);
  res.status(500).json({ message: "サーバーエラー" });
});

const server = app.listen(PORT, () => {
  log.info(`サーバーを起動しました（ポート ${PORT}）`);
  if (JWT_SECRET === "dev-secret-change-me") {
    log.warn("JWT_SECRET が開発用の初期値のままです。本番では必ず変更してください");
  }
  checkDatabases().then(syncAdminPassword);
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") log.error(`ポート ${PORT} はすでに使われているため起動できません`, err);
  else log.error("サーバーを起動できませんでした", err);
  process.exit(1);
});

// docker compose stop / down のとき
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    log.info("停止の指示を受けたため、サーバーを停止します");
    server.close(() => Promise.allSettled([pool.end(), logPool.end()]).then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

// どこでも捕まえられなかったエラー（プログラムの不具合）
process.on("unhandledRejection", (err) => log.error("処理されなかったエラーがあります（プログラムの不具合の可能性）", err));
process.on("uncaughtException", (err) => {
  log.error("想定外のエラーでサーバーが停止します", err);
  process.exit(1);
});
