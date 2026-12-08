/**
 * ログイン中のユーザー自身の設定（/api/account/...）。設定画面（歯車マーク）から呼ばれる。
 *
 *   GET   /api/account/me           自分のアカウント情報と表示設定
 *   PATCH /api/account/preferences  言語・テーマを変える（本人確認は不要）
 *   POST  /api/account/verify       本人確認: 今のパスワードを確かめ、5 分間有効な「確認済みトークン」を返す
 *   PATCH /api/account/profile      ユーザー名・表示名・メール・パスワードを変える
 *                                   （ヘッダー X-Reauth-Token に確認済みトークンが必要）
 *
 * どれも「Authorization: Bearer <ログイン時のトークン>」が必要。
 * エラーは { code, field?, message } で返す（code は画面が自分の言語で説明を出すための目印）。
 */
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { DB_TIMEOUT_MS, pool } from "./db.js";
import { log } from "./logger.js";
import { emailProblem, nameProblem, passwordProblem, usernameProblem } from "./passwordPolicy.js";
import { notifyUsersChanged } from "./admin.js";

const REAUTH_TTL_SECONDS = 5 * 60;
/** 本人確認の失敗がこの回数に達したら、しばらく受け付けない（パスワードの総当たり対策） */
const MAX_VERIFY_FAILURES = 5;
const VERIFY_LOCK_MS = 10 * 60 * 1000;

export const LANGUAGES = ["ja", "en"];
export const THEMES = ["system", "light", "dark"];

const query = (sql, params) => pool.query({ sql, timeout: DB_TIMEOUT_MS }, params);

/** 画面に渡すユーザー情報（ログイン・アカウント作成・設定の変更で同じ形） */
export function publicUser(row) {
  return {
    id: String(row.id),
    username: row.username,
    name: row.name,
    email: row.email,
    role: row.role,
    language: row.language,
    theme: row.theme,
  };
}

/**
 * 同じユーザー名・メールアドレス（大文字・小文字の違いも同じとみなす）が他の人にあれば、その問題を返す。
 * @param {number} [excludeId] 自分自身は除く（変更のとき）
 */
export async function findConflict({ username, email }, excludeId = 0) {
  const [rows] = await query(
    `SELECT lower(username) = lower(?) AS sameUsername, lower(email) = lower(?) AS sameEmail
       FROM users
      WHERE (lower(username) = lower(?) OR lower(email) = lower(?)) AND id <> ?`,
    [username ?? "", email ?? "", username ?? "", email ?? "", excludeId],
  );
  if (username && rows.some((r) => r.sameUsername)) {
    return { field: "username", code: "username_taken", message: "このユーザー名はすでに使われています" };
  }
  if (email && rows.some((r) => r.sameEmail)) {
    return { field: "email", code: "email_taken", message: "このメールアドレスはすでに登録されています" };
  }
  return null;
}

/** ユーザー番号ごとの本人確認の失敗回数（メモリ上。サーバーを再起動すると消える） */
const verifyFailures = new Map();

export function accountRouter(jwtSecret) {
  const router = express.Router();

  // ログイン中のユーザーだけを通す。req.user に DB の行を入れる
  router.use(async (req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    let payload;
    try {
      payload = jwt.verify(token ?? "", jwtSecret);
    } catch {
      return res.status(401).json({ code: "login_required", message: "ログインし直してください" });
    }
    // 本人確認用のトークンではログインの代わりにできない
    if (payload.purpose) return res.status(401).json({ code: "login_required", message: "ログインし直してください" });
    try {
      const [rows] = await query(
        "SELECT id, username, name, email, role, language, theme, password_hash FROM users WHERE id = ?",
        [Number(payload.sub)],
      );
      if (!rows[0]) return res.status(401).json({ code: "login_required", message: "ログインし直してください" });
      req.user = rows[0];
      next();
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", (req, res) => res.json({ user: publicUser(req.user) }));

  router.patch("/preferences", async (req, res, next) => {
    const { language, theme } = req.body ?? {};
    if (language !== undefined && !LANGUAGES.includes(language)) {
      return res.status(400).json({ code: "invalid_language", message: "言語の指定が正しくありません" });
    }
    if (theme !== undefined && !THEMES.includes(theme)) {
      return res.status(400).json({ code: "invalid_theme", message: "テーマの指定が正しくありません" });
    }
    try {
      const next = { language: language ?? req.user.language, theme: theme ?? req.user.theme };
      await query("UPDATE users SET language = ?, theme = ? WHERE id = ?", [next.language, next.theme, req.user.id]);
      res.json({ user: publicUser({ ...req.user, ...next }) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/verify", async (req, res, next) => {
    const { password } = req.body ?? {};
    const record = verifyFailures.get(req.user.id);
    if (record && record.count >= MAX_VERIFY_FAILURES && Date.now() - record.since < VERIFY_LOCK_MS) {
      log.warn(`本人確認を一時的に止めています（失敗が続いたため）: ${req.user.username}`);
      return res.status(429).json({
        code: "too_many_attempts",
        message: "本人確認の失敗が続いたため、しばらくしてからお試しください",
      });
    }
    try {
      if (typeof password !== "string" || !(await bcrypt.compare(password, req.user.password_hash))) {
        const fresh = !record || Date.now() - record.since >= VERIFY_LOCK_MS;
        verifyFailures.set(req.user.id, {
          count: fresh ? 1 : record.count + 1,
          since: fresh ? Date.now() : record.since,
        });
        log.warn(`本人確認に失敗しました（パスワードが違います）: ${req.user.username}`);
        return res.status(401).json({ code: "wrong_password", field: "currentPassword", message: "パスワードが違います" });
      }
      verifyFailures.delete(req.user.id);
      const reauthToken = jwt.sign({ sub: String(req.user.id), purpose: "reauth" }, jwtSecret, {
        expiresIn: REAUTH_TTL_SECONDS,
      });
      log.info(`本人確認ができました（アカウント情報の変更のため）: ${req.user.username}`);
      res.json({ reauthToken, expiresIn: REAUTH_TTL_SECONDS });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/profile", async (req, res, next) => {
    // 本人確認が済んでいるか（5 分以内・同じ人のもの）
    try {
      const payload = jwt.verify(req.get("x-reauth-token") ?? "", jwtSecret);
      if (payload.purpose !== "reauth" || Number(payload.sub) !== req.user.id) throw new Error("mismatch");
    } catch {
      return res.status(401).json({ code: "reauth_required", message: "もう一度パスワードを入力して本人確認をしてください" });
    }

    const body = req.body ?? {};
    const changes = {};
    if (body.username !== undefined && body.username !== req.user.username) changes.username = body.username;
    if (body.name !== undefined && body.name.trim?.() !== req.user.name) changes.name = body.name;
    if (body.email !== undefined && body.email.trim?.().toLowerCase() !== req.user.email) changes.email = body.email;
    const newPassword = body.newPassword || undefined;

    const problem =
      (changes.username !== undefined && usernameProblem(changes.username)) ||
      (changes.name !== undefined && nameProblem(changes.name)) ||
      (changes.email !== undefined && emailProblem(changes.email)) ||
      (newPassword !== undefined && passwordProblem(newPassword, "newPassword")) ||
      null;
    if (problem) return res.status(400).json(problem);
    if (changes.name !== undefined) changes.name = changes.name.trim();
    if (changes.email !== undefined) changes.email = changes.email.trim().toLowerCase();

    if (Object.keys(changes).length === 0 && !newPassword) {
      return res.json({ user: publicUser(req.user), changed: [] });
    }

    try {
      const conflict = await findConflict(changes, req.user.id);
      if (conflict) return res.status(409).json(conflict);

      const sets = Object.keys(changes).map((k) => `${k} = ?`);
      const params = Object.values(changes);
      if (newPassword) {
        sets.push("password_hash = ?");
        params.push(await bcrypt.hash(newPassword, 10));
      }
      await query(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`, [...params, req.user.id]);

      const changed = [...Object.keys(changes), ...(newPassword ? ["password"] : [])];
      const LABELS = { username: "ユーザー名", name: "表示名", email: "メールアドレス", password: "パスワード" };
      log.info(`アカウント情報を変更しました: ${req.user.username}（${changed.map((c) => LABELS[c]).join("・")}）`);
      notifyUsersChanged();
      res.json({ user: publicUser({ ...req.user, ...changes }), changed });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ code: "username_taken", field: "username", message: "このユーザー名かメールアドレスはすでに使われています" });
      }
      next(err);
    }
  });

  return router;
}
