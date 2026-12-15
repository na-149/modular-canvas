/**
 * 友達とチャット（/api/friends/...）。表は db/init/11_friends_chat.sql。
 *
 *   GET    /api/friends                   友達・届いた申請・送った申請の一覧（友達には未読数と最後のメッセージ付き）
 *   POST   /api/friends/requests          ユーザー名で友達申請 { username }
 *                                         （相手からの申請が届いていれば、そのまま友達になる）
 *   POST   /api/friends/requests/:id/accept  届いた申請を承認する
 *   DELETE /api/friends/requests/:id      届いた申請を断る・送った申請を取り消す
 *   DELETE /api/friends/:userId           友達をやめる（メッセージは残るが、友達に戻るまで見られない）
 *
 *   GET    /api/friends/invite            自分の友達追加の URL のコード（なければ作る）
 *   POST   /api/friends/invite/reset      コードを作り直す（前の URL は使えなくなる）
 *   GET    /api/friends/invite/:code      URL の持ち主を確かめる（友達になる前の確認画面用）
 *   POST   /api/friends/invite/:code      URL の持ち主と友達になる（URL を渡した = 承認済みとみなす）
 *
 *   GET    /api/friends/:userId/messages  メッセージ（?before=<id> でそれより前。古い順で返す）
 *   POST   /api/friends/:userId/messages  メッセージを送る { body }（友達どうしだけ）
 *   POST   /api/friends/:userId/read      相手からのメッセージを既読にする
 *
 *   GET    /api/friends/stream            リアルタイム配信（Server-Sent Events）
 *                                         event: message … 新しいメッセージ（自分が送ったものも）
 *                                         event: friends … 友達・申請が変わった（一覧を読み直す合図）
 *                                         event: read    … 相手が既読にした { userId }
 *
 * どれも「Authorization: Bearer <ログイン時のトークン>」が必要。
 */
import { randomBytes } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { DB_TIMEOUT_MS, pool } from "./db.js";
import { log } from "./logger.js";

const query = (sql, params) => pool.query({ sql, timeout: DB_TIMEOUT_MS }, params);

/** メッセージの最大文字数 */
const MAX_MESSAGE = 2000;
/** 1 回に返すメッセージの数 */
const PAGE_SIZE = 50;
/** 1 人が 1 分に送れるメッセージの数 */
const MAX_MESSAGES_PER_MINUTE = 30;
/** 1 人が 1 分に送れる友達申請の数（知らない人への大量の申請を防ぐ） */
const MAX_REQUESTS_PER_MINUTE = 10;
/** 友達の数の上限 */
const MAX_FRIENDS = 200;

const httpError = (status, code, message) => Object.assign(new Error(message), { status, code });

/** 1 分間の回数を数える（超えたら true） */
function limiter(max) {
  const recent = new Map();
  return (userId) => {
    const now = Date.now();
    const list = (recent.get(userId) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= max) return true;
    list.push(now);
    recent.set(userId, list);
    return false;
  };
}
const tooManyMessages = limiter(MAX_MESSAGES_PER_MINUTE);
const tooManyRequests = limiter(MAX_REQUESTS_PER_MINUTE);

/* ---------- リアルタイム配信（ユーザーごとの接続） ---------- */
const streams = new Map(); // userId → Set<(event, data) => void>
function notify(userId, event, data = {}) {
  for (const send of streams.get(Number(userId)) ?? []) send(event, data);
}

/* ---------- 形をそろえる ---------- */
const toUser = (row, prefix = "") => ({ id: String(row[`${prefix}id`]), username: row[`${prefix}username`], name: row[`${prefix}name`] });
const toMessage = (row) => ({
  id: String(row.id),
  from: String(row.sender_id),
  to: String(row.recipient_id),
  body: row.body,
  at: new Date(row.created_at).toISOString(),
  read: row.read_at !== null,
});

/** 2 人の関係（なければ null） */
async function relation(a, b) {
  const [rows] = await query(
    "SELECT id, requester_id, addressee_id, status FROM friendships WHERE user_low = LEAST(?, ?) AND user_high = GREATEST(?, ?)",
    [a, b, a, b],
  );
  return rows[0] ?? null;
}

async function areFriends(a, b) {
  return (await relation(a, b))?.status === "accepted";
}

async function friendCount(userId) {
  const [[row]] = await query(
    "SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)",
    [userId, userId],
  );
  return Number(row.n);
}

/** 友達にする（申請中ならそれを承認、なければ友達の行を作る） */
async function makeFriends(me, other) {
  const rel = await relation(me, other);
  if (rel?.status === "accepted") return false;
  if ((await friendCount(me)) >= MAX_FRIENDS || (await friendCount(other)) >= MAX_FRIENDS) {
    throw httpError(409, "too_many_friends", `友達は ${MAX_FRIENDS} 人までです`);
  }
  if (rel) {
    await query("UPDATE friendships SET status = 'accepted', accepted_at = UTC_TIMESTAMP(3) WHERE id = ?", [rel.id]);
  } else {
    await query(
      "INSERT INTO friendships (requester_id, addressee_id, user_low, user_high, status, accepted_at) VALUES (?, ?, LEAST(?, ?), GREATEST(?, ?), 'accepted', UTC_TIMESTAMP(3))",
      [me, other, me, other, me, other],
    );
  }
  return true;
}

const newCode = () => randomBytes(16).toString("base64url"); // 22 文字

async function inviteCode(userId, renew = false) {
  if (!renew) {
    const [rows] = await query("SELECT code FROM friend_invites WHERE user_id = ?", [userId]);
    if (rows[0]) return rows[0].code;
  }
  const code = newCode();
  await query(
    "INSERT INTO friend_invites (user_id, code) VALUES (?, ?) ON DUPLICATE KEY UPDATE code = VALUES(code), created_at = UTC_TIMESTAMP(3)",
    [userId, code],
  );
  return code;
}

async function inviteOwner(code) {
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(code)) return null;
  const [rows] = await query(
    "SELECT u.id, u.username, u.name FROM friend_invites i JOIN users u ON u.id = i.user_id WHERE i.code = ?",
    [code],
  );
  return rows[0] ?? null;
}

/** URL の :userId を確かめて、友達でなければ 403 */
async function friendParam(req) {
  const other = Number(req.params.userId);
  if (!Number.isInteger(other) || other <= 0) throw httpError(404, "not_found", "ユーザーが見つかりません");
  if (!(await areFriends(req.userId, other))) throw httpError(403, "not_friends", "友達どうしでないとメッセージは使えません");
  return other;
}

export function friendsRouter(jwtSecret) {
  const router = express.Router();

  // ログイン中のユーザーだけを通す
  router.use((req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    try {
      const payload = jwt.verify(token ?? "", jwtSecret);
      if (payload.purpose) throw new Error("not a login token"); // 本人確認用のトークンでは使えない
      req.userId = Number(payload.sub);
      next();
    } catch {
      res.status(401).json({ code: "login_required", message: "ログインし直してください" });
    }
  });

  // async のルートのエラーを、下のエラー処理に渡す
  const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

  /* ---------- 一覧 ---------- */
  router.get(
    "/",
    wrap(async (req, res) => {
      const me = req.userId;
      const [friends] = await query(
        `SELECT u.id, u.username, u.name, f.accepted_at,
                (SELECT COUNT(*) FROM direct_messages m
                  WHERE m.sender_id = u.id AND m.recipient_id = ? AND m.read_at IS NULL) AS unread,
                (SELECT JSON_OBJECT('id', m.id, 'sender_id', m.sender_id, 'recipient_id', m.recipient_id, 'body', m.body,
                                    'created_at', m.created_at, 'read_at', m.read_at)
                   FROM direct_messages m
                  WHERE (m.sender_id = u.id AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = u.id)
                  ORDER BY m.id DESC LIMIT 1) AS last_message
           FROM friendships f
           JOIN users u ON u.id = IF(f.requester_id = ?, f.addressee_id, f.requester_id)
          WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)`,
        [me, me, me, me, me, me],
      );
      const [pending] = await query(
        `SELECT f.id AS request_id, f.requester_id, f.created_at, u.id, u.username, u.name
           FROM friendships f
           JOIN users u ON u.id = IF(f.requester_id = ?, f.addressee_id, f.requester_id)
          WHERE f.status = 'pending' AND (f.requester_id = ? OR f.addressee_id = ?)
          ORDER BY f.id DESC`,
        [me, me, me],
      );
      const list = friends.map((r) => {
        const last = typeof r.last_message === "string" ? JSON.parse(r.last_message) : r.last_message;
        return {
          ...toUser(r),
          since: r.accepted_at ? new Date(r.accepted_at).toISOString() : null,
          unread: Number(r.unread),
          lastMessage: last ? toMessage({ ...last, created_at: last.created_at.replace(" ", "T") + "Z" }) : null,
        };
      });
      // 最後にやりとりした順（やりとりがなければ友達になった順）
      const at = (f) => f.lastMessage?.at ?? f.since ?? "";
      list.sort((a, b) => (at(a) < at(b) ? 1 : -1));
      const request = (r) => ({ id: String(r.request_id), user: toUser(r), at: new Date(r.created_at).toISOString() });
      res.json({
        friends: list,
        incoming: pending.filter((r) => r.requester_id !== me).map(request),
        outgoing: pending.filter((r) => r.requester_id === me).map(request),
      });
    }),
  );

  /* ---------- 申請 ---------- */
  router.post(
    "/requests",
    wrap(async (req, res) => {
      const me = req.userId;
      const username = typeof req.body?.username === "string" ? req.body.username.trim().replace(/^@/, "") : "";
      if (!username) throw httpError(400, "username_required", "ユーザー名を入れてください");
      if (tooManyRequests(me)) throw httpError(429, "too_many_requests", "少し待ってからもう一度送ってください");
      const [[user]] = await query("SELECT id, username, name FROM users WHERE username = ?", [username]);
      if (!user) throw httpError(404, "user_not_found", "そのユーザー名の人は見つかりません");
      if (user.id === me) throw httpError(400, "cannot_add_self", "自分には申請できません");

      const rel = await relation(me, user.id);
      if (rel?.status === "accepted") throw httpError(409, "already_friends", "すでに友達です");
      if (rel && rel.requester_id === me) throw httpError(409, "already_requested", "すでに申請しています");
      if (rel) {
        // 相手から申請が届いていた → そのまま友達になる
        await makeFriends(me, user.id);
        notify(me, "friends");
        notify(user.id, "friends");
        return res.json({ status: "accepted", user: toUser(user) });
      }
      await query(
        "INSERT INTO friendships (requester_id, addressee_id, user_low, user_high) VALUES (?, ?, LEAST(?, ?), GREATEST(?, ?))",
        [me, user.id, me, user.id, me, user.id],
      );
      notify(me, "friends");
      notify(user.id, "friends");
      log.info(`友達申請: ${me} → ${user.id}`);
      res.status(201).json({ status: "requested", user: toUser(user) });
    }),
  );

  router.post(
    "/requests/:id/accept",
    wrap(async (req, res) => {
      const [[rel]] = await query(
        "SELECT id, requester_id FROM friendships WHERE id = ? AND addressee_id = ? AND status = 'pending'",
        [Number(req.params.id), req.userId],
      );
      if (!rel) throw httpError(404, "request_not_found", "申請が見つかりません");
      await makeFriends(req.userId, rel.requester_id);
      notify(req.userId, "friends");
      notify(rel.requester_id, "friends");
      res.status(204).end();
    }),
  );

  router.delete(
    "/requests/:id",
    wrap(async (req, res) => {
      const [[rel]] = await query(
        "SELECT id, requester_id, addressee_id FROM friendships WHERE id = ? AND status = 'pending' AND (requester_id = ? OR addressee_id = ?)",
        [Number(req.params.id), req.userId, req.userId],
      );
      if (!rel) throw httpError(404, "request_not_found", "申請が見つかりません");
      await query("DELETE FROM friendships WHERE id = ?", [rel.id]);
      notify(rel.requester_id, "friends");
      notify(rel.addressee_id, "friends");
      res.status(204).end();
    }),
  );

  /* ---------- 友達追加の URL ---------- */
  router.get(
    "/invite",
    wrap(async (req, res) => res.json({ code: await inviteCode(req.userId) })),
  );

  router.post(
    "/invite/reset",
    wrap(async (req, res) => res.json({ code: await inviteCode(req.userId, true) })),
  );

  router.get(
    "/invite/:code",
    wrap(async (req, res) => {
      const owner = await inviteOwner(req.params.code);
      if (!owner) throw httpError(404, "invite_not_found", "この URL は使えません（作り直された可能性があります）");
      const status = owner.id === req.userId ? "self" : (await areFriends(req.userId, owner.id)) ? "friends" : "none";
      res.json({ user: toUser(owner), status });
    }),
  );

  router.post(
    "/invite/:code",
    wrap(async (req, res) => {
      const owner = await inviteOwner(req.params.code);
      if (!owner) throw httpError(404, "invite_not_found", "この URL は使えません（作り直された可能性があります）");
      if (owner.id === req.userId) throw httpError(400, "cannot_add_self", "自分の URL です");
      if (await makeFriends(req.userId, owner.id)) {
        notify(req.userId, "friends");
        notify(owner.id, "friends");
        log.info(`URL で友達になりました: ${req.userId} と ${owner.id}`);
      }
      res.json({ user: toUser(owner) });
    }),
  );

  /* ---------- リアルタイム配信 ---------- */
  router.get("/stream", (req, res) => {
    res.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const me = req.userId;
    if (!streams.has(me)) streams.set(me, new Set());
    streams.get(me).add(send);
    send("ready", {});
    // 途中の機器に「止まった接続」と見なされて切られないよう、定期的に空のコメントを送る
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      const set = streams.get(me);
      set?.delete(send);
      if (set?.size === 0) streams.delete(me);
    });
  });

  /* ---------- 友達をやめる ---------- */
  router.delete(
    "/:userId",
    wrap(async (req, res) => {
      const other = Number(req.params.userId);
      const rel = Number.isInteger(other) ? await relation(req.userId, other) : null;
      if (rel?.status !== "accepted") throw httpError(404, "not_friends", "友達ではありません");
      await query("DELETE FROM friendships WHERE id = ?", [rel.id]);
      notify(req.userId, "friends");
      notify(other, "friends");
      res.status(204).end();
    }),
  );

  /* ---------- メッセージ ---------- */
  router.get(
    "/:userId/messages",
    wrap(async (req, res) => {
      const other = await friendParam(req);
      const before = Number(req.query.before);
      const [rows] = await query(
        `SELECT id, sender_id, recipient_id, body, created_at, read_at FROM direct_messages
          WHERE ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))
            ${Number.isInteger(before) && before > 0 ? "AND id < ?" : ""}
          ORDER BY id DESC LIMIT ?`,
        [req.userId, other, other, req.userId, ...(Number.isInteger(before) && before > 0 ? [before] : []), PAGE_SIZE + 1],
      );
      const more = rows.length > PAGE_SIZE;
      res.json({ messages: rows.slice(0, PAGE_SIZE).reverse().map(toMessage), more });
    }),
  );

  router.post(
    "/:userId/messages",
    wrap(async (req, res) => {
      const other = await friendParam(req);
      const body = typeof req.body?.body === "string" ? req.body.body.replace(/\r\n/g, "\n").trim() : "";
      if (!body) throw httpError(400, "empty_message", "メッセージを入れてください");
      if (body.length > MAX_MESSAGE) throw httpError(400, "message_too_long", `メッセージは ${MAX_MESSAGE} 文字までです`);
      if (tooManyMessages(req.userId)) throw httpError(429, "too_many_messages", "少し待ってからもう一度送ってください");
      const [result] = await query("INSERT INTO direct_messages (sender_id, recipient_id, body) VALUES (?, ?, ?)", [
        req.userId,
        other,
        body,
      ]);
      const [[row]] = await query("SELECT id, sender_id, recipient_id, body, created_at, read_at FROM direct_messages WHERE id = ?", [
        result.insertId,
      ]);
      const message = toMessage(row);
      notify(req.userId, "message", message);
      notify(other, "message", message);
      res.status(201).json({ message });
    }),
  );

  router.post(
    "/:userId/read",
    wrap(async (req, res) => {
      const other = await friendParam(req);
      const [result] = await query(
        "UPDATE direct_messages SET read_at = UTC_TIMESTAMP(3) WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL",
        [other, req.userId],
      );
      if (result.affectedRows > 0) notify(other, "read", { userId: String(req.userId) });
      res.status(204).end();
    }),
  );

  // このルーターのエラー（httpError はそのまま返す。ほかはサーバー全体のエラー処理へ）
  router.use((err, _req, res, next) => {
    if (err?.status && err.code) return res.status(err.status).json({ code: err.code, message: err.message });
    next(err);
  });

  return router;
}
