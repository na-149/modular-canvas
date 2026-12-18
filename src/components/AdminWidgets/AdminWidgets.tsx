import { useEffect, useMemo, useRef, useState } from "react";
import { AdminAuthError, AdminUser, fetchLoginLogs, fetchUsers, LoginRecord, LogLevel, ServerLog } from "../../api/admin";
import { useSessionToken } from "../../auth/SessionTokenContext";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { StreamStatus, subscribeAdminStream } from "./adminStream";
import "./AdminWidgets.css";

/**
 * サイト管理ウィジェット（管理者だけが置ける）。中身は管理者用 API から読み、自動で新しくなる。
 * 管理者でなくなったときは「権限がありません」と出す（API 側でも毎回確かめている）。
 */

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
/** ウィジェットに出すログの数 */
const MAX_SHOWN_LOGS = 100;
/** ウィジェットに出すログイン記録の数 */
const MAX_SHOWN_LOGINS = 30;

const STATUS_KEY: Record<StreamStatus, MessageKey> = {
  connecting: "adminWidget.connecting",
  open: "adminWidget.live",
  closed: "adminWidget.reconnecting",
  forbidden: "adminWidget.forbidden",
};

function StatusLine({ status, extra }: { status: StreamStatus; extra?: string }) {
  const { t } = usePreferences();
  return (
    <div className={`admin-widget__status admin-widget__status--${status}`} role="status">
      <span className="admin-widget__dot" aria-hidden="true" />
      {t(STATUS_KEY[status])}
      {extra && <span className="admin-widget__extra">{extra}</span>}
    </div>
  );
}

function Forbidden() {
  const { t } = usePreferences();
  return <p className="admin-widget__forbidden">{t("adminWidget.forbidden")}</p>;
}

/** 新しいものが下に増えるリスト。一番下を見ているときだけ、自動で下へ送る */
function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  const onScroll = () => {
    const el = ref.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };
  return { ref, onScroll };
}

/* ---------- サーバーログ ---------- */

export function AdminLogsWidget({ minLevel }: { minLevel: "info" | "warn" | "error" }) {
  const { t } = usePreferences();
  const token = useSessionToken();
  const [logs, setLogs] = useState<ServerLog[]>([]);
  const [status, setStatus] = useState<StreamStatus>("connecting");

  useEffect(() => subscribeAdminStream(token, { onLogs: setLogs, onStatus: setStatus }), [token]);

  const shown = useMemo(
    () => logs.filter((l) => LEVEL_ORDER[l.level] >= LEVEL_ORDER[minLevel]).slice(-MAX_SHOWN_LOGS),
    [logs, minLevel],
  );
  const { ref, onScroll } = useStickToBottom(shown);

  if (status === "forbidden") return <Forbidden />;
  return (
    <div className="admin-widget">
      <StatusLine status={status} extra={minLevel !== "info" ? t(minLevel === "warn" ? "adminWidget.warnAndAbove" : "adminWidget.errorOnly") : undefined} />
      <div ref={ref} onScroll={onScroll} className="admin-widget__scroll admin-logs" role="log" aria-live="off">
        {shown.length === 0 ? (
          <p className="admin-widget__empty">{t("adminWidget.noLogs")}</p>
        ) : (
          shown.map((l) => (
            <div key={l.id} className={`admin-logs__row admin-logs__row--${l.level}`}>
              <span className="admin-logs__time">{l.time.slice(-8)}</span>
              <span className="admin-logs__level">{l.label}</span>
              <span className="admin-logs__msg">{l.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ---------- ログイン履歴 ---------- */

export function AdminLoginsWidget({ onlyFailures }: { onlyFailures: boolean }) {
  const { t } = usePreferences();
  const token = useSessionToken();
  const [records, setRecords] = useState<LoginRecord[]>([]);
  const [status, setStatus] = useState<StreamStatus>("connecting");

  useEffect(() => {
    let cancelled = false;
    fetchLoginLogs(token, { limit: 100 }).then(
      (list) => !cancelled && setRecords((prev) => mergeLogins(prev, list)),
      (err) => !cancelled && err instanceof AdminAuthError && setStatus("forbidden"),
    );
    const stop = subscribeAdminStream(token, {
      onLogin: (record) => setRecords((prev) => mergeLogins(prev, [record])),
      onStatus: (s) => setStatus((prev) => (prev === "forbidden" ? prev : s)),
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [token]);

  const shown = useMemo(
    () => records.filter((r) => !onlyFailures || r.result === "失敗").slice(0, MAX_SHOWN_LOGINS),
    [records, onlyFailures],
  );

  if (status === "forbidden") return <Forbidden />;
  return (
    <div className="admin-widget">
      <StatusLine status={status} extra={onlyFailures ? t("adminWidget.failuresOnly") : undefined} />
      <div className="admin-widget__scroll">
        {shown.length === 0 ? (
          <p className="admin-widget__empty">{t("adminWidget.noLogins")}</p>
        ) : (
          <ul className="admin-logins">
            {shown.map((r) => {
              const ok = r.result === "成功";
              return (
                <li key={r.id} className="admin-logins__row">
                  <span className={`admin-logins__result admin-logins__result--${ok ? "ok" : "ng"}`}>
                    {ok ? t("adminWidget.success") : t("adminWidget.failure")}
                  </span>
                  <span className="admin-logins__who">{r.userName || r.identifier}</span>
                  <span className="admin-logins__time">{r.time.slice(5, 16)}</span>
                  <span className="admin-logins__detail">
                    {[ok ? "" : r.reason, r.browser, r.os].filter(Boolean).join(" · ")}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** 新しい順に並べ、同じ記録は 1 つにする */
function mergeLogins(current: LoginRecord[], incoming: LoginRecord[]): LoginRecord[] {
  const byId = new Map(current.map((r) => [r.id, r]));
  for (const r of incoming) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, 200);
}

/* ---------- アカウントの概要 ---------- */

export function AdminUsersWidget() {
  const { t } = usePreferences();
  const token = useSessionToken();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [status, setStatus] = useState<StreamStatus>("connecting");

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchUsers(token).then(
        (list) => !cancelled && setUsers(list),
        (err) => !cancelled && err instanceof AdminAuthError && setStatus("forbidden"),
      );
    load();
    const stop = subscribeAdminStream(token, {
      onUsersChanged: load,
      onStatus: (s) => setStatus((prev) => (prev === "forbidden" ? prev : s)),
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [token]);

  if (status === "forbidden") return <Forbidden />;
  const recent = [...(users ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const admins = users?.filter((u) => u.role === "admin").length ?? 0;
  const locked = users?.filter((u) => u.lockedAt).length ?? 0;

  return (
    <div className="admin-widget">
      <StatusLine status={status} />
      <div className="admin-users__stats">
        <div>
          <span className="admin-users__num">{users?.length ?? "–"}</span>
          {t("adminWidget.accounts")}
        </div>
        <div>
          <span className="admin-users__num">{users ? admins : "–"}</span>
          {t("adminWidget.admins")}
        </div>
        <div>
          <span className={`admin-users__num${locked > 0 ? " admin-users__num--warn" : ""}`}>{users ? locked : "–"}</span>
          {t("adminWidget.locked")}
        </div>
      </div>
      {recent.length > 0 && (
        <>
          <p className="admin-users__heading">{t("adminWidget.recentAccounts")}</p>
          <ul className="admin-users__list">
            {recent.map((u) => (
              <li key={u.id}>
                <span className="admin-users__name">{u.name}</span>
                <span className="admin-users__username">@{u.username}</span>
                <span className="admin-users__date">{u.createdAt.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
