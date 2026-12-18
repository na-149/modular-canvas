/**
 * 管理者用 API（server/src/admin.js）。どれもログイン時のトークンが必要。
 */

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  name: string;
  role: "user" | "admin";
  createdAt: string;
  lastLoginAt: string | null;
  successCount: number;
  failureCount: number;
  /** ロックした日時（日本時間）。null ならロックしていない */
  lockedAt: string | null;
  /** パスワードを続けて間違えている回数（5 回でロック） */
  failedStreak: number;
}

export interface LoginRecord {
  id: number;
  time: string;
  result: "成功" | "失敗";
  reason: string;
  identifier: string;
  userId: number | null;
  userName: string;
  ip: string;
  network: string;
  browser: string;
  os: string;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface ServerLog {
  id: number;
  time: string;
  level: LogLevel;
  label: string;
  message: string;
  detail: string | null;
}

/** 401 / 403 のときに投げる。画面はログインし直しを促す */
export class AdminAuthError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "AdminAuthError";
  }
}

async function get<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`/api/admin${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new AdminAuthError(body.message ?? "権限がありません", res.status);
  if (!res.ok) throw new Error(body.message ?? `読み込みに失敗しました（${res.status}）`);
  return body as T;
}

export const fetchUsers = (token: string) =>
  get<{ users: AdminUser[] }>("/users", token).then((r) => r.users);

/** アカウントのロックを解除する */
export async function unlockUser(token: string, id: number): Promise<void> {
  const res = await fetch(`/api/admin/users/${id}/unlock`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  if (res.ok) return;
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new AdminAuthError(body.message ?? "権限がありません", res.status);
  throw new Error(body.message ?? `ロックを解除できませんでした（${res.status}）`);
}

export const fetchLoginLogs = (token: string, filter: { userId?: number; limit?: number } = {}) => {
  const q = new URLSearchParams();
  if (filter.userId !== undefined) q.set("userId", String(filter.userId));
  q.set("limit", String(filter.limit ?? 200));
  return get<{ logs: LoginRecord[] }>(`/login-logs?${q}`, token).then((r) => r.logs);
};

export interface StreamHandlers {
  onLogs: (logs: ServerLog[]) => void;
  onLog: (log: ServerLog) => void;
  onLogin: (record: LoginRecord) => void;
  /** アカウントが増えた（一覧を読み直す合図） */
  onUsersChanged: () => void;
  onStatus: (status: "connecting" | "open" | "closed") => void;
  onAuthError: (err: AdminAuthError) => void;
}

/**
 * リアルタイム配信（/api/admin/stream、Server-Sent Events）を受け取る。
 * EventSource はヘッダーにトークンを付けられないので fetch で読む。
 * 切れたら 3 秒後につなぎ直す。戻り値の関数で終了。
 */
export function openAdminStream(token: string, h: StreamHandlers): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const dispatch = (event: string, data: string) => {
    const value = JSON.parse(data);
    if (event === "logs") h.onLogs(value);
    else if (event === "log") h.onLog(value);
    else if (event === "login") h.onLogin(value);
    else if (event === "users") h.onUsersChanged();
  };

  const connect = async () => {
    h.onStatus("connecting");
    controller = new AbortController();
    try {
      const res = await fetch("/api/admin/stream", {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (res.status === 401 || res.status === 403) {
        const body = await res.json().catch(() => ({}));
        stopped = true;
        h.onStatus("closed");
        return h.onAuthError(new AdminAuthError(body.message ?? "権限がありません", res.status));
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      h.onStatus("open");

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
    h.onStatus("closed");
    retry = setTimeout(connect, 3000);
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    controller?.abort();
  };
}
