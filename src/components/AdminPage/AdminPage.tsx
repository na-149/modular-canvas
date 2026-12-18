import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { SessionUser } from "../../api/auth";
import {
  AdminAuthError,
  AdminUser,
  fetchLoginLogs,
  fetchUsers,
  LoginRecord,
  LogLevel,
  openAdminStream,
  ServerLog,
  unlockUser,
} from "../../api/admin";
import SettingsMenu, { SettingsTab } from "../Settings/SettingsMenu";
import AccountMenu from "../AccountMenu/AccountMenu";
import "./AdminPage.css";

interface AdminPageProps {
  token: string;
  user: SessionUser;
  onUserUpdated: (user: SessionUser) => void;
  onLogout: () => void;
}

type Tab = "live" | "logins" | "users";
type StreamStatus = "connecting" | "open" | "closed";

/** 画面に残すサーバーログの上限（古いものから消す） */
const MAX_LOGS = 1000;

const STATUS_TEXT: Record<StreamStatus, string> = {
  connecting: "接続中…",
  open: "リアルタイム受信中",
  closed: "切断（再接続します）",
};

/** 管理者用の画面。サーバーログ・ログイン履歴・アカウントをリアルタイムで見る */
export default function AdminPage({ token, user, onUserUpdated, onLogout }: AdminPageProps) {
  // 開いているタブは URL の # に残す（再読み込みしても同じタブ）
  const [tab, setTab] = useState<Tab>(() => {
    const hash = window.location.hash.slice(1);
    return hash === "logins" || hash === "users" ? hash : "live";
  });
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [logs, setLogs] = useState<ServerLog[]>([]);
  const [logins, setLogins] = useState<LoginRecord[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [userFilter, setUserFilter] = useState<AdminUser | null>(null);
  /** 別のタブを見ている間に届いた件数 */
  const [unread, setUnread] = useState<Record<Tab, number>>({ live: 0, logins: 0, users: 0 });
  /** アカウントのメニューの「アカウント設定」から、設定パネルをアカウントのタブで開く */
  const [settingsRequest, setSettingsRequest] = useState<{ tab: SettingsTab; at: number } | null>(null);

  const tabRef = useRef(tab);
  tabRef.current = tab;
  const userFilterRef = useRef(userFilter);
  userFilterRef.current = userFilter;

  const handleError = useCallback((err: unknown) => {
    if (err instanceof AdminAuthError) setAuthError(err.message);
    else setLoadError(err instanceof Error ? err.message : "読み込みに失敗しました");
  }, []);

  const reloadUsers = useCallback(
    () => fetchUsers(token).then(setUsers, handleError),
    [token, handleError],
  );

  // ログイン履歴（アカウントで絞り込んでいるときは、その人の分を読み直す）
  useEffect(() => {
    fetchLoginLogs(token, { userId: userFilter?.id }).then(setLogins, handleError);
  }, [token, userFilter, handleError]);

  useEffect(() => {
    reloadUsers();
  }, [reloadUsers]);

  // リアルタイム配信
  useEffect(() => {
    const bump = (t: Tab) => {
      if (tabRef.current !== t) setUnread((u) => ({ ...u, [t]: u[t] + 1 }));
    };
    let usersTimer: ReturnType<typeof setTimeout> | undefined;

    const close = openAdminStream(token, {
      onStatus: setStatus,
      onLogs: (initial) => setLogs(initial),
      onLog: (entry) => {
        setLogs((prev) => [...prev.slice(-(MAX_LOGS - 1)), entry]);
        bump("live");
      },
      onLogin: (record) => {
        const filter = userFilterRef.current;
        if (!filter || record.userId === filter.id) setLogins((prev) => [record, ...prev]);
        bump("logins");
        // ログイン回数・最終ログインを更新（続けて届いたらまとめて 1 回）
        clearTimeout(usersTimer);
        usersTimer = setTimeout(reloadUsers, 500);
      },
      onUsersChanged: () => {
        reloadUsers();
        bump("users");
      },
      onAuthError: (err) => setAuthError(err.message),
    });
    return () => {
      clearTimeout(usersTimer);
      close();
    };
  }, [token, reloadUsers]);

  const openTab = (t: Tab) => {
    setTab(t);
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", t === "live" ? pathname + search : `#${t}`);
    setUnread((u) => ({ ...u, [t]: 0 }));
  };

  const showLoginsOf = (u: AdminUser) => {
    setUserFilter(u);
    openTab("logins");
  };

  // ロックを解除したら一覧を読み直す（リアルタイム配信でも届くが、切れているときのために）
  const unlock = (u: AdminUser) => unlockUser(token, u.id).then(reloadUsers, handleError);

  return (
    <div className="admin">
      <header className="admin__bar">
        <div className="admin__brand">
          <span className="brand-mark" aria-hidden="true" />
          Modular Canvas
          <span className="admin__badge">管理</span>
        </div>
        <div className="admin__user">
          <span className={`admin__status admin__status--${status}`} role="status">
            <span className="admin__status-dot" aria-hidden="true" />
            {STATUS_TEXT[status]}
          </span>
          <Link to="/" className="admin__btn">
            ホームへ
          </Link>
          <AccountMenu
            user={user}
            onOpenSettings={() => setSettingsRequest({ tab: "account", at: Date.now() })}
            onLogout={onLogout}
          />
          <SettingsMenu token={token} user={user} onUserUpdated={onUserUpdated} openRequest={settingsRequest} />
        </div>
      </header>

      <nav className="admin__tabs" role="tablist" aria-label="表示の切り替え">
        {(
          [
            ["live", "リアルタイムログ"],
            ["logins", "ログイン履歴"],
            ["users", "アカウント"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className="admin__tab"
            onClick={() => openTab(key)}
          >
            {label}
            {unread[key] > 0 && <span className="admin__unread">{unread[key] > 99 ? "99+" : unread[key]}</span>}
          </button>
        ))}
      </nav>

      <main className="admin__main">
        {authError && (
          <div className="admin__alert" role="alert">
            {authError}。管理者のアカウントでログインし直してください。
            <button type="button" className="admin__btn" onClick={onLogout}>
              ログインし直す
            </button>
          </div>
        )}
        {loadError && !authError && (
          <div className="admin__alert" role="alert">
            {loadError}
          </div>
        )}

        {tab === "live" && <LiveLogs logs={logs} onClear={() => setLogs([])} />}
        {tab === "logins" && (
          <LoginTable records={logins} userFilter={userFilter} onClearFilter={() => setUserFilter(null)} />
        )}
        {tab === "users" && <UserTable users={users} onShowLogins={showLoginsOf} onUnlock={unlock} />}
      </main>
    </div>
  );
}

/* ---------- リアルタイムログ ---------- */

const LEVEL_OPTIONS: [LogLevel, string][] = [
  ["info", "情報"],
  ["warn", "注意"],
  ["error", "エラー"],
];

function LiveLogs({ logs, onClear }: { logs: ServerLog[]; onClear: () => void }) {
  const [levels, setLevels] = useState<Record<LogLevel, boolean>>({ debug: true, info: true, warn: true, error: true });
  const [query, setQuery] = useState("");
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<ServerLog[] | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);

  // 一時停止中は、止めた時点の内容を表示し続ける
  const source = paused && frozen ? frozen : logs;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return source.filter(
      (l) => levels[l.level] && (!q || `${l.message}\n${l.detail ?? ""}`.toLowerCase().includes(q)),
    );
  }, [source, levels, query]);

  // 一番下を見ているときだけ、新しいログに合わせて自動でスクロール
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [shown]);

  const togglePause = () => {
    setFrozen(paused ? null : logs);
    setPaused(!paused);
  };

  return (
    <section className="panel" aria-label="リアルタイムログ">
      <div className="panel__tools">
        <div className="chips" role="group" aria-label="表示するレベル">
          {LEVEL_OPTIONS.map(([level, label]) => (
            <label key={level} className={`chip chip--${level}`}>
              <input
                type="checkbox"
                checked={levels[level]}
                onChange={(e) => setLevels((v) => ({ ...v, [level]: e.target.checked }))}
              />
              {label}
            </label>
          ))}
        </div>
        <input
          type="search"
          className="panel__search"
          placeholder="ログを検索"
          aria-label="ログを検索"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="panel__actions">
          <button type="button" className="admin__btn" onClick={togglePause} aria-pressed={paused}>
            {paused ? `再開（新着 ${logs.length - (frozen?.length ?? 0)} 件）` : "一時停止"}
          </button>
          <button type="button" className="admin__btn" onClick={onClear}>
            表示をクリア
          </button>
        </div>
      </div>

      <ol
        ref={listRef}
        className="logs"
        aria-live={paused ? "off" : "polite"}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {shown.length === 0 && <li className="logs__empty">表示するログはありません</li>}
        {shown.map((l) => (
          <li key={l.id} className={`logs__row logs__row--${l.level}`}>
            <span className="logs__time">{l.time}</span>
            <span className="logs__level">{l.label}</span>
            <span className="logs__msg">
              {l.message}
              {l.detail && <span className="logs__detail">{l.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="panel__note">
        サーバーが起動してからの直近 500 件と、そのあと届いたログを表示しています。サーバーを再起動すると消えます。
      </p>
    </section>
  );
}

/* ---------- ログイン履歴 ---------- */

function LoginTable({
  records,
  userFilter,
  onClearFilter,
}: {
  records: LoginRecord[];
  userFilter: AdminUser | null;
  onClearFilter: () => void;
}) {
  const [result, setResult] = useState<"all" | "成功" | "失敗">("all");
  const shown = result === "all" ? records : records.filter((r) => r.result === result);
  const failures = records.filter((r) => r.result === "失敗").length;

  return (
    <section className="panel" aria-label="ログイン履歴">
      <div className="panel__tools">
        <div className="chips" role="radiogroup" aria-label="結果で絞り込み">
          {(
            [
              ["all", `すべて ${records.length}`],
              ["成功", `成功 ${records.length - failures}`],
              ["失敗", `失敗 ${failures}`],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="chip">
              <input type="radio" name="result" checked={result === value} onChange={() => setResult(value)} />
              {label}
            </label>
          ))}
        </div>
        {userFilter && (
          <span className="filter-tag">
            {userFilter.name}（{userFilter.username}）だけを表示中
            <button type="button" onClick={onClearFilter} aria-label="絞り込みを解除">
              ×
            </button>
          </span>
        )}
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>日時</th>
              <th>結果</th>
              <th>内容</th>
              <th>入力されたID</th>
              <th>ユーザー名</th>
              <th>接続元</th>
              <th>ブラウザ / OS</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={7} className="table__empty">
                  記録はありません
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.id} className={r.result === "失敗" ? "is-failure" : undefined}>
                <td className="nowrap mono">{r.time}</td>
                <td>
                  <span className={`pill ${r.result === "成功" ? "pill--ok" : "pill--ng"}`}>{r.result}</span>
                </td>
                <td>{r.reason}</td>
                <td className="mono">{r.identifier}</td>
                <td>{r.userName}</td>
                <td className="nowrap">
                  <span className="mono">{r.ip}</span>
                  <span className="muted"> · {r.network}</span>
                </td>
                <td className="nowrap">
                  {r.browser} / {r.os}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panel__note">新しい順に最大 200 件と、画面を開いてから届いた記録を表示しています。</p>
    </section>
  );
}

/* ---------- アカウント ---------- */

function UserTable({
  users,
  onShowLogins,
  onUnlock,
}: {
  users: AdminUser[];
  onShowLogins: (u: AdminUser) => void;
  onUnlock: (u: AdminUser) => Promise<unknown>;
}) {
  /** 解除を送っているアカウント（二重に押されないように） */
  const [unlocking, setUnlocking] = useState<number | null>(null);
  return (
    <section className="panel" aria-label="アカウント">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>番号</th>
              <th>ユーザー名</th>
              <th>表示名</th>
              <th>メールアドレス</th>
              <th>権限</th>
              <th>作成日時</th>
              <th>最終ログイン</th>
              <th className="num">成功</th>
              <th className="num">失敗</th>
              <th>状態</th>
              <th aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td className="mono">{u.id}</td>
                <td className="mono">{u.username}</td>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  <span className={`pill ${u.role === "admin" ? "pill--admin" : ""}`}>
                    {u.role === "admin" ? "管理者" : "一般"}
                  </span>
                </td>
                <td className="nowrap mono">{u.createdAt}</td>
                <td className="nowrap mono">{u.lastLoginAt ?? <span className="muted">なし</span>}</td>
                <td className="num mono">{u.successCount}</td>
                <td className={`num mono ${u.failureCount > 0 ? "warn" : ""}`}>{u.failureCount}</td>
                <td className="nowrap">
                  {u.lockedAt ? (
                    <span className="pill pill--ng" title={`${u.lockedAt} にロック`}>
                      ロック中
                    </span>
                  ) : u.failedStreak > 0 ? (
                    <span className="muted">続けて {u.failedStreak} 回失敗</span>
                  ) : (
                    <span className="muted">－</span>
                  )}
                </td>
                <td>
                  <div className="admin__row-actions">
                    {u.lockedAt && (
                      <button
                        type="button"
                        className="admin__btn admin__btn--sm admin__btn--primary"
                        disabled={unlocking === u.id}
                        onClick={() => {
                          setUnlocking(u.id);
                          onUnlock(u).finally(() => setUnlocking(null));
                        }}
                      >
                        ロックを解除
                      </button>
                    )}
                    <button type="button" className="admin__btn admin__btn--sm" onClick={() => onShowLogins(u)}>
                      履歴を見る
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panel__note">パスワードは表示しません（保存しているのは元に戻せない形のハッシュだけです）。</p>
      <p className="panel__note">
        パスワードを 5 回続けて間違えたアカウントはロックされ、パスワードが合っていてもログインできなくなります。時間がたっても解けないので、「ロックを解除」で戻してください（管理アカウント admin は、サーバーを起動し直しても解けます）。
      </p>
    </section>
  );
}
