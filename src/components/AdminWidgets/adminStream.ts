import { AdminAuthError, LoginRecord, openAdminStream, ServerLog } from "../../api/admin";

/**
 * 管理ウィジェット用に、管理者用のリアルタイム配信（/api/admin/stream）を 1 本だけつないで共有する。
 * ウィジェットがいくつ置かれていても接続は 1 本。最後のウィジェットが消えたら切る。
 */
export type StreamStatus = "connecting" | "open" | "closed" | "forbidden";

export interface AdminStreamListener {
  /** これまでのサーバーログ（新しいものが後ろ）。変わるたびに呼ばれる */
  onLogs?: (logs: ServerLog[]) => void;
  onLogin?: (record: LoginRecord) => void;
  onUsersChanged?: () => void;
  onStatus?: (status: StreamStatus) => void;
}

/** 覚えておくサーバーログの数 */
const MAX_LOGS = 300;

interface Shared {
  token: string;
  listeners: Set<AdminStreamListener>;
  logs: ServerLog[];
  status: StreamStatus;
  stop: () => void;
}

let shared: Shared | null = null;

const each = (fn: (l: AdminStreamListener) => void) => shared?.listeners.forEach(fn);

function connect(token: string): Shared {
  const s: Shared = { token, listeners: new Set(), logs: [], status: "connecting", stop: () => {} };
  const setStatus = (status: StreamStatus) => {
    s.status = status;
    each((l) => l.onStatus?.(status));
  };
  s.stop = openAdminStream(token, {
    onLogs: (logs) => {
      s.logs = logs.slice(-MAX_LOGS);
      each((l) => l.onLogs?.(s.logs));
    },
    onLog: (log) => {
      s.logs = [...s.logs, log].slice(-MAX_LOGS);
      each((l) => l.onLogs?.(s.logs));
    },
    onLogin: (record) => each((l) => l.onLogin?.(record)),
    onUsersChanged: () => each((l) => l.onUsersChanged?.()),
    onStatus: (status) => setStatus(status),
    onAuthError: (_err: AdminAuthError) => setStatus("forbidden"),
  });
  return s;
}

/** 配信を受け取り始める。戻り値の関数で受け取りをやめる */
export function subscribeAdminStream(token: string, listener: AdminStreamListener): () => void {
  if (shared && shared.token !== token) {
    shared.stop();
    shared = null;
  }
  shared ??= connect(token);
  const s = shared;
  s.listeners.add(listener);
  // あとから加わったウィジェットにも、今の状態をすぐ渡す
  listener.onStatus?.(s.status);
  if (s.logs.length) listener.onLogs?.(s.logs);

  return () => {
    s.listeners.delete(listener);
    if (s.listeners.size === 0 && shared === s) {
      s.stop();
      shared = null;
    }
  };
}
