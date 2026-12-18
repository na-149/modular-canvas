import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { checkDatabases, DB_TIMEOUT_MS, logPool, pool } from "./db.js";
import { log, requestLogger } from "./logger.js";
import { recordLogin } from "./loginLog.js";
import { adminRouter, notifyUsersChanged, syncAdminPassword } from "./admin.js";
import { signupProblem } from "./passwordPolicy.js";
import { accountRouter, findConflict, LANGUAGES, publicUser, THEMES } from "./account.js";
import { accessLogger } from "./accessLog.js";
import { chatRouter } from "./chat.js";
import { canvasRouter } from "./canvas.js";
import { friendsRouter } from "./friends.js";

const PORT = Number(process.env.PORT ?? 3000);

/**
 * パスワードを続けてこの回数だけ間違えると、そのアカウントをロックする（db/init/13_login_lockout.sql）。
 * ロック中はパスワードが合っていてもログインできない。解除は管理者が管理画面で行う
 */
export const LOCKOUT_THRESHOLD = 5;
const LOCKED_RESPONSE = {
  code: "account_locked",
  message: "このアカウントはロックされています。管理者に解除を頼んでください",
};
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
        sql: `SELECT id, username, name, email, role, language, theme, password_hash, failed_login_count, locked_at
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
    // ロック中は、パスワードを確かめずに断る（当てずっぽうを続けられないように）
    if (user.locked_at) {
      recordLogin(req, { success: false, identifier: id, user, failureReason: "locked" });
      return res.status(423).json(LOCKED_RESPONSE);
    }
    if (!(await bcrypt.compare(password, user.password_hash))) {
      recordLogin(req, { success: false, identifier: id, user, failureReason: "wrong_password" });
      // 続けて間違えた回数を 1 つ増やし、しきい値に届いたらロックする。
      // 同時に来ても数え漏れがないよう DB の中で数え、ロックは「まだロックしていない」ときだけ付ける
      // （affectedRows が 1 なら、この試行でロックした。ログと管理画面への知らせは 1 回だけ出す）
      await pool.query(
        { sql: "UPDATE users SET failed_login_count = failed_login_count + 1 WHERE id = ?", timeout: DB_TIMEOUT_MS },
        [user.id],
      );
      const [locked] = await pool.query(
        {
          sql: "UPDATE users SET locked_at = UTC_TIMESTAMP(3) WHERE id = ? AND locked_at IS NULL AND failed_login_count >= ?",
          timeout: DB_TIMEOUT_MS,
        },
        [user.id, LOCKOUT_THRESHOLD],
      );
      if (locked.affectedRows === 1) {
        log.warn(`アカウントをロックしました: ${user.username}（${user.name}）パスワードを ${LOCKOUT_THRESHOLD} 回続けて間違えました`);
        notifyUsersChanged(); // 管理画面のアカウント一覧に「ロック中」を出す
      }
      const [[after]] = await pool.query({ sql: "SELECT locked_at FROM users WHERE id = ?", timeout: DB_TIMEOUT_MS }, [user.id]);
      if (after?.locked_at) return res.status(423).json(LOCKED_RESPONSE);
      return res.status(401).json({ message: "認証に失敗しました" });
    }
    // 成功したら、続けて間違えた回数を 0 に戻す
    if (user.failed_login_count !== 0) {
      await pool.query({ sql: "UPDATE users SET failed_login_count = 0 WHERE id = ?", timeout: DB_TIMEOUT_MS }, [user.id]);
    }

    recordLogin(req, { success: true, identifier: id, user });
    res.locals.userId = user.id; // アクセス履歴に「誰がログインしたか」を残す
    const token = jwt.sign({ sub: String(user.id) }, JWT_SECRET, { expiresIn: "1h" });
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    log.error("ログイン処理中にエラーが発生しました", err);
    recordLogin(req, { success: false, identifier: id, failureReason: "server_error" });
    res.status(500).json({ message: "サーバーエラー" });
  }
});

// アカウント作成。作ったらそのままログインした状態にする（レスポンスはログインと同じ形）
app.post("/api/auth/signup", async (req, res) => {
  const body = req.body ?? {};
  const problem = signupProblem(body);
  if (problem) {
    log.warn(`アカウント作成を受け付けませんでした: ${problem.message}`);
    return res.status(400).json(problem);
  }

  const username = body.username;
  const name = body.name.trim();
  const email = body.email.trim().toLowerCase();
  // 作成した時点の画面の言語・テーマをそのまま引き継ぐ（設定画面で後から変えられる）
  const language = LANGUAGES.includes(body.language) ? body.language : "ja";
  const theme = THEMES.includes(body.theme) ? body.theme : "light";
  try {
    // 大文字・小文字の違いだけのユーザー名やメールアドレスも重複として扱う
    const conflict = await findConflict({ username, email });
    if (conflict) return res.status(409).json(conflict);

    const [result] = await pool.query(
      {
        sql: `INSERT INTO users (username, email, name, role, language, theme, password_hash)
              VALUES (?, ?, ?, 'user', ?, ?, ?)`,
        timeout: DB_TIMEOUT_MS,
      },
      [username, email, name, language, theme, await bcrypt.hash(body.password, 10)],
    );
    const user = { id: result.insertId, username, name, email, role: "user", language, theme };
    log.info(`アカウントを作成しました: ${username}（${name}）`);
    notifyUsersChanged();
    res.locals.userId = user.id;

    const token = jwt.sign({ sub: String(user.id) }, JWT_SECRET, { expiresIn: "1h" });
    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    // 同時に同じ名前で作られたとき（上の確認と登録の間に割り込まれた）
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ field: "username", code: "username_taken", message: "このユーザー名かメールアドレスはすでに使われています" });
    }
    log.error("アカウント作成中にエラーが発生しました", err);
    res.status(500).json({ message: "サーバーエラー" });
  }
});

// 自分の設定（歯車マークの設定画面）。中身は account.js
app.use("/api/account", accountRouter(JWT_SECRET));

// 上部バーの AI チャット。中身は chat.js
app.use("/api/chat", chatRouter(JWT_SECRET));

// キャンバスに置いたウィジェット。中身は canvas.js
app.use("/api/canvas", canvasRouter(JWT_SECRET));

// 友達とチャット。中身は friends.js
app.use("/api/friends", friendsRouter(JWT_SECRET));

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
