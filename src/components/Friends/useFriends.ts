import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acceptFriendRequest,
  DirectMessage,
  FriendsError,
  FriendsList,
  listFriends,
  listMessages,
  markRead,
  openFriendsStream,
  removeFriend,
  removeFriendRequest,
  sendFriendRequest,
  sendMessage,
} from "../../api/friends";
import type { MessageKey } from "../../i18n/messages";

/** サーバーのエラーコード → 画面の文言のキー */
const ERROR_KEYS: Record<string, MessageKey> = {
  username_required: "friends.errorUsernameRequired",
  user_not_found: "friends.errorUserNotFound",
  cannot_add_self: "friends.errorSelf",
  already_friends: "friends.errorAlreadyFriends",
  already_requested: "friends.errorAlreadyRequested",
  too_many_requests: "friends.errorTooFast",
  too_many_messages: "friends.errorTooFast",
  too_many_friends: "friends.errorTooManyFriends",
  request_not_found: "friends.errorRequestGone",
  not_friends: "friends.errorNotFriends",
  invite_not_found: "friends.errorInviteNotFound",
  message_too_long: "friends.errorTooLong",
  empty_message: "friends.errorEmpty",
  network: "common.networkError",
};

export function friendsErrorKey(err: unknown): MessageKey {
  return (err instanceof FriendsError && ERROR_KEYS[err.code]) || "friends.errorGeneric";
}

export interface Conversation {
  messages: DirectMessage[];
  /** もっと前のメッセージがあるか */
  more: boolean;
  loading: boolean;
}

const EMPTY: FriendsList = { friends: [], incoming: [], outgoing: [] };

/**
 * 友達の一覧・申請・メッセージの状態。リアルタイム配信で、届いたメッセージや申請をすぐ反映する。
 * 上部バーの「友達」ボタンの数字（未読 + 届いた申請）を出すため、パネルを閉じていても動かす。
 */
export function useFriends(token: string, myId: string, onLoginRequired: () => void) {
  const [list, setList] = useState<FriendsList>(EMPTY);
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  /** 開いているチャットの相手（パネルを閉じているときは null） */
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;
  const loginRef = useRef(onLoginRequired);
  loginRef.current = onLoginRequired;

  const handle = useCallback((err: unknown) => {
    if (err instanceof FriendsError && err.status === 401) loginRef.current();
    throw err;
  }, []);

  const reload = useCallback(() => {
    if (!token.includes(".")) return;
    listFriends(token).then(setList, (err) => {
      if (err instanceof FriendsError && err.status === 401) loginRef.current();
    });
  }, [token]);

  const patchConversation = (userId: string, fn: (c: Conversation) => Conversation) =>
    setConversations((all) => (all[userId] ? { ...all, [userId]: fn(all[userId]) } : all));

  /** チャットを開いたとき・つなぎ直したときに、最新のメッセージを読み込む */
  const loadLatest = useCallback(
    (userId: string) => {
      setConversations((all) => ({ ...all, [userId]: { messages: all[userId]?.messages ?? [], more: all[userId]?.more ?? false, loading: true } }));
      listMessages(token, userId).then(
        (r) => setConversations((all) => ({ ...all, [userId]: { messages: r.messages, more: r.more, loading: false } })),
        (err) => {
          patchConversation(userId, (c) => ({ ...c, loading: false }));
          if (err instanceof FriendsError && err.status === 401) loginRef.current();
        },
      );
    },
    [token],
  );

  const read = useCallback(
    (userId: string) => {
      setList((l) => ({ ...l, friends: l.friends.map((f) => (f.id === userId ? { ...f, unread: 0 } : f)) }));
      markRead(token, userId).catch(() => {});
    },
    [token],
  );

  // リアルタイム配信（モックのトークンでは動かさない。401 でログアウトしてしまうため）
  useEffect(() => {
    if (!token.includes(".")) return;
    return openFriendsStream(token, {
      onOpen: () => {
        reload();
        if (activeRef.current) loadLatest(activeRef.current);
      },
      onFriendsChanged: reload,
      onRead: (userId) =>
        patchConversation(userId, (c) => ({ ...c, messages: c.messages.map((m) => (m.to === userId ? { ...m, read: true } : m)) })),
      onMessage: (m) => {
        // 自分が送ったものは to、届いたものは from が相手
        const otherId = m.from === myId ? m.to : m.from;
        const incoming = m.from === otherId;
        const looking = activeRef.current === otherId;
        setList((l) => {
          const f = l.friends.find((x) => x.id === otherId);
          if (!f) return l;
          const updated = { ...f, lastMessage: m, unread: incoming && !looking ? f.unread + 1 : f.unread };
          return { ...l, friends: [updated, ...l.friends.filter((x) => x !== f)] };
        });
        patchConversation(otherId, (c) => (c.messages.some((x) => x.id === m.id) ? c : { ...c, messages: [...c.messages, m] }));
        if (incoming && looking) read(otherId);
      },
      onAuthError: () => loginRef.current(),
    });
  }, [token, myId, reload, loadLatest, read]);

  /** チャットを開く・閉じる（null） */
  const openChat = useCallback(
    (userId: string | null) => {
      setActiveId(userId);
      if (!userId) return;
      loadLatest(userId);
      read(userId);
    },
    [loadLatest, read],
  );

  const loadOlder = useCallback(
    (userId: string) => {
      const c = conversations[userId];
      if (!c || c.loading || !c.more || !c.messages.length) return;
      patchConversation(userId, (x) => ({ ...x, loading: true }));
      listMessages(token, userId, c.messages[0].id).then(
        (r) =>
          patchConversation(userId, (x) => ({
            messages: [...r.messages.filter((m) => !x.messages.some((y) => y.id === m.id)), ...x.messages],
            more: r.more,
            loading: false,
          })),
        () => patchConversation(userId, (x) => ({ ...x, loading: false })),
      );
    },
    [token, conversations],
  );

  const send = useCallback(
    async (userId: string, body: string) => {
      const m = await sendMessage(token, userId, body).catch(handle);
      // 配信より先に返事が来ることもあるので、ここでも足す（同じ id は足さない）
      patchConversation(userId, (c) => (c.messages.some((x) => x.id === m.id) ? c : { ...c, messages: [...c.messages, m] }));
      setList((l) => {
        const f = l.friends.find((x) => x.id === userId);
        return f ? { ...l, friends: [{ ...f, lastMessage: m }, ...l.friends.filter((x) => x !== f)] } : l;
      });
    },
    [token, handle],
  );

  const request = useCallback(
    async (username: string) => {
      const r = await sendFriendRequest(token, username).catch(handle);
      reload();
      return r;
    },
    [token, reload, handle],
  );

  const accept = useCallback((id: string) => acceptFriendRequest(token, id).catch(handle).finally(reload), [token, reload, handle]);
  const removeRequest = useCallback((id: string) => removeFriendRequest(token, id).catch(handle).finally(reload), [token, reload, handle]);
  const unfriend = useCallback(
    (userId: string) =>
      removeFriend(token, userId)
        .catch(handle)
        .finally(() => {
          if (activeRef.current === userId) setActiveId(null);
          reload();
        }),
    [token, reload, handle],
  );

  /** 上部バーのボタンに出す数（未読のメッセージ + 届いた申請） */
  const badge = useMemo(() => list.friends.reduce((n, f) => n + f.unread, 0) + list.incoming.length, [list]);

  return { ...list, badge, conversations, activeId, openChat, loadOlder, send, request, accept, removeRequest, unfriend, reload };
}

export type FriendsState = ReturnType<typeof useFriends>;
