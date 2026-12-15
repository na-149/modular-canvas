/**
 * 友達とチャットの API（server/src/friends.js）。
 */

export interface FriendUser {
  id: string;
  username: string;
  name: string;
}

export interface DirectMessage {
  id: string;
  from: string;
  to: string;
  body: string;
  /** 送った時刻（ISO 8601） */
  at: string;
  /** 相手が読んだか */
  read: boolean;
}

export interface Friend extends FriendUser {
  since: string | null;
  /** 自分がまだ読んでいない、相手からのメッセージの数 */
  unread: number;
  lastMessage: DirectMessage | null;
}

export interface FriendRequest {
  id: string;
  user: FriendUser;
  at: string;
}

export interface FriendsList {
  friends: Friend[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
}

export class FriendsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "FriendsError";
  }
}

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/friends${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new FriendsError("network", 0, "network");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new FriendsError(data.message ?? `HTTP ${res.status}`, res.status, data.code ?? (res.status === 401 ? "login_required" : "unknown"));
  return data as T;
}

export const listFriends = (token: string) => call<FriendsList>(token, "GET", "");
export const sendFriendRequest = (token: string, username: string) =>
  call<{ status: "requested" | "accepted"; user: FriendUser }>(token, "POST", "/requests", { username });
export const acceptFriendRequest = (token: string, id: string) => call<void>(token, "POST", `/requests/${id}/accept`);
export const removeFriendRequest = (token: string, id: string) => call<void>(token, "DELETE", `/requests/${id}`);
export const removeFriend = (token: string, userId: string) => call<void>(token, "DELETE", `/${userId}`);

export const getInviteCode = (token: string) => call<{ code: string }>(token, "GET", "/invite").then((r) => r.code);
export const resetInviteCode = (token: string) => call<{ code: string }>(token, "POST", "/invite/reset").then((r) => r.code);
export const previewInvite = (token: string, code: string) =>
  call<{ user: FriendUser; status: "self" | "friends" | "none" }>(token, "GET", `/invite/${encodeURIComponent(code)}`);
export const acceptInvite = (token: string, code: string) =>
  call<{ user: FriendUser }>(token, "POST", `/invite/${encodeURIComponent(code)}`).then((r) => r.user);

/** 友達追加の URL（このサイトの /friend/<コード>） */
export const inviteUrl = (code: string) => `${window.location.origin}/friend/${code}`;

export const listMessages = (token: string, userId: string, before?: string) =>
  call<{ messages: DirectMessage[]; more: boolean }>(token, "GET", `/${userId}/messages${before ? `?before=${before}` : ""}`);
export const sendMessage = (token: string, userId: string, body: string) =>
  call<{ message: DirectMessage }>(token, "POST", `/${userId}/messages`, { body }).then((r) => r.message);
export const markRead = (token: string, userId: string) => call<void>(token, "POST", `/${userId}/read`);

export interface FriendsStreamHandlers {
  onMessage: (message: DirectMessage) => void;
  /** 友達・申請が変わった（一覧を読み直す合図） */
  onFriendsChanged: () => void;
  /** 相手が既読にした */
  onRead: (userId: string) => void;
  /** つながった（つなぎ直したときも。切れていたあいだの分を読み直す合図） */
  onOpen: () => void;
  onAuthError: () => void;
}

/**
 * リアルタイム配信（/api/friends/stream、Server-Sent Events）を受け取る。
 * EventSource はヘッダーにトークンを付けられないので fetch で読む。
 * 切れたら 3 秒後につなぎ直す。戻り値の関数で終了。
 */
export function openFriendsStream(token: string, h: FriendsStreamHandlers): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const dispatch = (event: string, data: string) => {
    const value = JSON.parse(data);
    if (event === "message") h.onMessage(value);
    else if (event === "friends") h.onFriendsChanged();
    else if (event === "read") h.onRead(String(value.userId));
    else if (event === "ready") h.onOpen();
  };

  const connect = async () => {
    controller = new AbortController();
    try {
      const res = await fetch("/api/friends/stream", { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
      if (res.status === 401) {
        stopped = true;
        return h.onAuthError();
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const chunk = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          let event = "message";
          const data: string[] = [];
          for (const line of chunk.split("\n")) {
            if (line.startsWith("event: ")) event = line.slice(7);
            else if (line.startsWith("data: ")) data.push(line.slice(6));
          }
          if (data.length) dispatch(event, data.join("\n"));
        }
      }
    } catch {
      /* 切断。下でつなぎ直す */
    }
    if (stopped) return;
    retry = setTimeout(connect, 3000);
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    controller?.abort();
  };
}
