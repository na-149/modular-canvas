/**
 * 管理者用 API（/api/admin/...）。管理画面（フロントの /admin）から呼ばれる。
 *
 *   GET /api/admin/users       アカウント一覧（ログイン回数・最終ログイン付き。パスワードは返さない）
 *   POST /api/admin/users/:id/unlock  ロックを解除する（パスワードを続けて間違えた回数も 0 に戻す）
 *   GET /api/admin/login-logs  ログイン履歴（?userId= / ?result=成功|失敗 / ?limit= で絞り込み）
 *   GET /api/admin/stream      リアルタイム配信（Server-Sent Events）
 *                              event: logs  … 接続した時点までのサーバーログ（配列）
 *                              event: log   … 新しいサーバーログ 1 件
 *                              event: login … 新しいログイン記録 1 件
 *                              event: users … アカウントが増えた（一覧を読み直す合図）
 *
 * どれも「Authorization: Bearer <ログイン時のトークン>」が必要で、
 * 呼ばれるたびに DB で role = 'admin' かを確かめる（権限を外せばすぐ使えなくなる）。
 */
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { DB_TIMEOUT_MS, pool } from "./db.js";
import { log, onLog, recentLogs } from "./logger.js";
import { fetchLoginHistory, onLoginRecorded } from "./loginLog.js";

/** そのユーザーが今も管理者か（DB で確かめる。読めなければ管理者ではないとみなす） */
export async function userIsAdmin(userId) {
  try {
    const [rows] = await pool.query({ sql: "SELECT role FROM users WHERE id = ?", timeout: DB_TIMEOUT_MS }, [Number(userId)]);
    return rows[0]?.role === "admin";
  } catch {
    return false;
  }
}

/** 管理者だけを通す。通したら req.admin に { id, name } を入れる */
export function requireAdmin(jwtSecret) {
  return async (req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    let userId;
    try {
      const payload = jwt.verify(token ?? "", jwtSecret);
      if (payload.purpose) throw new Error("本人確認用のトークンはログインの代わりにできない");
      userId = Number(payload.sub);
    } catch {
      return res.status(401).json({ message: "ログインし直してください" });
    }
    try {
      const [rows] = await pool.query(
        { sql: "SELECT id, name, role FROM users WHERE id = ?", timeout: DB_TIMEOUT_MS },
        [userId],
      );
      const user = rows[0];
      if (user?.role !== "admin") {
        log.warn(`管理画面へのアクセスを拒否しました: ${user ? user.name : `ユーザー番号 ${userId}`}（管理者ではありません）`);
        return res.status(403).json({ message: "管理者だけが使えます" });
      }
      req.admin = { id: user.id, name: user.name };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function adminRouter(jwtSecret) {
  const router = express.Router();
  router.use(requireAdmin(jwtSecret));

  router.get("/users", async (_req, res, next) => {
    try {
      // 日時は日本時間の文字列で返す。回数は CAST しないと文字列で返ってくる
      const [rows] = await pool.query({
        sql: `SELECT u.id, u.username, u.email, u.name, u.role,
                     DATE_FORMAT(CONVERT_TZ(u.created_at, '+00:00', '+09:00'), '%Y/%m/%d %H:%i') AS createdAt,
                     DATE_FORMAT(CONVERT_TZ(u.locked_at, '+00:00', '+09:00'), '%Y/%m/%d %H:%i:%s') AS lockedAt,
                     u.failed_login_count AS failedStreak,
                     DATE_FORMAT(CONVERT_TZ(MAX(CASE WHEN l.success THEN l.occurred_at END), '+00:00', '+09:00'),
                                 '%Y/%m/%d %H:%i:%s') AS lastLoginAt,
                     CAST(COALESCE(SUM(l.success = 1), 0) AS SIGNED) AS successCount,
                     CAST(COALESCE(SUM(l.success = 0), 0) AS SIGNED) AS failureCount
                FROM users u
                LEFT JOIN canvas_logs.login_logs l ON l.user_id = u.id
               GROUP BY u.id
               ORDER BY u.id`,
        timeout: DB_TIMEOUT_MS,
      });
      res.json({ users: rows });
    } catch (err) {
      next(err);
    }
  });

  // ロックを解除する。解除した管理者と相手をサーバーログに残す
  router.post("/users/:id/unlock", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "アカウントの番号が正しくありません" });
    try {
      const [rows] = await pool.query(
        { sql: "SELECT username, name, locked_at FROM users WHERE id = ?", timeout: DB_TIMEOUT_MS },
        [id],
      );
      const user = rows[0];
      if (!user) return res.status(404).json({ message: "アカウントが見つかりません" });
      await pool.query(
        { sql: "UPDATE users SET locked_at = NULL, failed_login_count = 0 WHERE id = ?", timeout: DB_TIMEOUT_MS },
        [id],
      );
      if (user.locked_at) log.info(`アカウントのロックを解除しました: ${user.username}（${user.name}）解除した管理者: ${req.admin.name}`);
      notifyUsersChanged();
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get("/login-logs", async (req, res, next) => {
    const { userId, result, limit } = req.query;
    try {
      const rows = await fetchLoginHistory({
        userId: userId ? Number(userId) : undefined,
        result: result === "成功" || result === "失敗" ? result : undefined,
        limit: Math.min(Math.max(Number(limit) || 200, 1), 1000),
      });
      res.json({ logs: rows });
    } catch (err) {
      next(err);
    }
  });

  router.get("/stream", (req, res) => {
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();

    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send("logs", recentLogs());
    const offLog = onLog((entry) => send("log", entry));
    const offLogin = onLoginRecorded((row) => send("login", row));
    const offUsers = onUsersChanged(() => send("users", {}));
    // 途中の機器に「止まった接続」と見なされて切られないよう、定期的に空のコメントを送る
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);

    log.info(`管理画面のリアルタイム表示を開始しました: ${req.admin.name}`);
    req.on("close", () => {
      offLog();
      offLogin();
      offUsers();
      clearInterval(ping);
      log.info(`管理画面のリアルタイム表示を終了しました: ${req.admin.name}`);
    });
  });

  return router;
}

const usersListeners = new Set();

/** アカウントが増えた・変わったときに呼ぶ。管理画面のアカウント一覧が読み直される */
export function notifyUsersChanged() {
  for (const fn of usersListeners) fn();
}

function onUsersChanged(fn) {
  usersListeners.add(fn);
  return () => usersListeners.delete(fn);
}

const DEFAULT_ADMIN_PASSWORD = "admin1234";

/**
 * 起動時: .env の ADMIN_PASSWORD があれば管理アカウント admin のパスワードをそれにする。
 * 初期値（admin1234）のままなら注意を出す。
 * 管理アカウント admin がロックされていたら解除する（解除できる人がいなくならないように）。
 */
export async function syncAdminPassword() {
  try {
    const [rows] = await pool.query(
      { sql: "SELECT id, password_hash, locked_at FROM users WHERE username = 'admin' AND role = 'admin'", timeout: DB_TIMEOUT_MS },
    );
    const admin = rows[0];
    if (!admin) return;

    if (admin.locked_at) {
      await pool.query(
        { sql: "UPDATE users SET locked_at = NULL, failed_login_count = 0 WHERE id = ?", timeout: DB_TIMEOUT_MS },
        [admin.id],
      );
      log.warn("管理アカウント admin のロックを、サーバーの起動時に解除しました");
    }

    const wanted = process.env.ADMIN_PASSWORD;
    if (wanted && !(await bcrypt.compare(wanted, admin.password_hash))) {
      await pool.query(
        { sql: "UPDATE users SET password_hash = ? WHERE id = ?", timeout: DB_TIMEOUT_MS },
        [await bcrypt.hash(wanted, 10), admin.id],
      );
      log.info("管理アカウント admin のパスワードを ADMIN_PASSWORD の値に変更しました");
    } else if (!wanted && (await bcrypt.compare(DEFAULT_ADMIN_PASSWORD, admin.password_hash))) {
      log.warn(`管理アカウント admin のパスワードが初期値（${DEFAULT_ADMIN_PASSWORD}）のままです。.env の ADMIN_PASSWORD で変更してください`);
    }
  } catch (err) {
    log.error("管理アカウントのパスワードを確認できませんでした", err);
  }
}
