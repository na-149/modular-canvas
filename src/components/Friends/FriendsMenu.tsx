import { FormEvent, KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Friend, getInviteCode, inviteUrl, resetInviteCode } from "../../api/friends";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { friendsErrorKey, FriendsState } from "./useFriends";
import { useConfirm } from "../ConfirmDialog/ConfirmDialog";
import "./Friends.css";

interface FriendsMenuProps {
  token: string;
  myId: string;
  friends: FriendsState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Tab = "list" | "requests" | "add";

/** メッセージの最大文字数（サーバーと同じ） */
const MAX_MESSAGE = 2000;

/**
 * 上部バーの「友達」。押すと右側にパネルが開く。
 *   友達: 一覧。押すとその人とのチャットになる
 *   申請: 届いた申請（承認・断る）と送った申請（取り消す）
 *   追加: ユーザー名で申請する・自分の友達追加の URL を渡す
 * ボタンの数字は、まだ読んでいないメッセージと届いた申請の合計。
 */
export default function FriendsMenu({ token, myId, friends, open, onOpenChange }: FriendsMenuProps) {
  const { t } = usePreferences();
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<Tab>("list");
  const chatWith = friends.activeId ? friends.friends.find((f) => f.id === friends.activeId) ?? null : null;

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  const close = () => {
    onOpenChange(false);
    buttonRef.current?.focus();
  };

  const panelId = `${uid}-panel`;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`ai-chat-toggle${open ? " ai-chat-toggle--open" : ""}`}
        onClick={() => (open ? close() : onOpenChange(true))}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={friends.badge ? t("friends.labelWithCount", { n: friends.badge }) : t("friends.label")}
      >
        <PeopleIcon />
        {t("friends.label")}
        {friends.badge > 0 && <span className="friends__badge">{friends.badge > 99 ? "99+" : friends.badge}</span>}
      </button>

      {open && (
        <section
          ref={panelRef}
          id={panelId}
          className="ai-chat friends"
          aria-label={t("friends.label")}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              if (chatWith) friends.openChat(null);
              else close();
            }
          }}
        >
          {chatWith ? (
            <ChatView token={token} myId={myId} friend={chatWith} friends={friends} onBack={() => friends.openChat(null)} onClose={close} />
          ) : (
            <>
              <header className="ai-chat__head">
                <span className="ai-chat__title">
                  <PeopleIcon />
                  {t("friends.label")}
                </span>
                <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
                  ×
                </button>
              </header>
              <div className="friends__tabs" role="tablist">
                {(
                  [
                    ["list", t("friends.tabList"), friends.friends.length],
                    ["requests", t("friends.tabRequests"), friends.incoming.length],
                    ["add", t("friends.tabAdd"), 0],
                  ] as const
                ).map(([key, label, n]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    className="friends__tab"
                    onClick={() => setTab(key)}
                  >
                    {label}
                    {n > 0 && <span className={`friends__count${key === "requests" ? " friends__count--alert" : ""}`}>{n}</span>}
                  </button>
                ))}
              </div>
              <div className="friends__body" role="tabpanel">
                {tab === "list" && <FriendList friends={friends} myId={myId} onAdd={() => setTab("add")} />}
                {tab === "requests" && <Requests friends={friends} />}
                {tab === "add" && <AddFriend token={token} friends={friends} />}
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}

/* ---------- 友達の一覧 ---------- */

function FriendList({ friends, myId, onAdd }: { friends: FriendsState; myId: string; onAdd: () => void }) {
  const { t } = usePreferences();
  const time = useTimeFormat();
  if (!friends.friends.length) {
    return (
      <div className="friends__empty">
        <p>{t("friends.emptyList")}</p>
        <button type="button" className="widget__btn widget__btn--primary" onClick={onAdd}>
          {t("friends.tabAdd")}
        </button>
      </div>
    );
  }
  return (
    <ul className="friends__list">
      {friends.friends.map((f) => (
        <li key={f.id}>
          <button type="button" className="friends__row" onClick={() => friends.openChat(f.id)}>
            <Avatar name={f.name} />
            <span className="friends__who">
              <span className="friends__name">
                {f.name}
                <span className="friends__user">@{f.username}</span>
              </span>
              <span className={`friends__last${f.unread ? " friends__last--unread" : ""}`}>
                {f.lastMessage
                  ? (f.lastMessage.from === myId ? t("friends.you") : "") + f.lastMessage.body.replace(/\s+/g, " ")
                  : t("friends.noMessages")}
              </span>
            </span>
            <span className="friends__meta">
              {f.lastMessage && <time dateTime={f.lastMessage.at}>{time(f.lastMessage.at)}</time>}
              {f.unread > 0 && (
                <span className="friends__badge" aria-label={t("friends.unread", { n: f.unread })}>
                  {f.unread}
                </span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ---------- 申請 ---------- */

function Requests({ friends }: { friends: FriendsState }) {
  const { t } = usePreferences();
  const confirm = useConfirm();
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const run = (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    fn().catch((err) => setError(friendsErrorKey(err))).finally(() => setBusy(null));
  };

  return (
    <div className="friends__section-wrap">
      {error && (
        <p className="friends__msg friends__msg--error" role="alert">
          {t(error)}
        </p>
      )}
      <h3 className="friends__h">{t("friends.incoming")}</h3>
      {friends.incoming.length === 0 ? (
        <p className="friends__none">{t("friends.noIncoming")}</p>
      ) : (
        <ul className="friends__list">
          {friends.incoming.map((r) => (
            <li key={r.id} className="friends__req">
              <Avatar name={r.user.name} />
              <span className="friends__who">
                <span className="friends__name">{r.user.name}</span>
                <span className="friends__user">@{r.user.username}</span>
              </span>
              <span className="friends__actions">
                <button type="button" className="widget__btn" disabled={busy === r.id} onClick={async () => (await confirm({ title: t("confirm.declineTitle"), body: t("confirm.decline", { name: r.user.name }), confirmLabel: t("friends.decline") })) && run(r.id, () => friends.removeRequest(r.id))}>
                  {t("friends.decline")}
                </button>
                <button
                  type="button"
                  className="widget__btn widget__btn--primary"
                  disabled={busy === r.id}
                  onClick={() => run(r.id, () => friends.accept(r.id))}
                >
                  {t("friends.accept")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="friends__h">{t("friends.outgoing")}</h3>
      {friends.outgoing.length === 0 ? (
        <p className="friends__none">{t("friends.noOutgoing")}</p>
      ) : (
        <ul className="friends__list">
          {friends.outgoing.map((r) => (
            <li key={r.id} className="friends__req">
              <Avatar name={r.user.name} />
              <span className="friends__who">
                <span className="friends__name">{r.user.name}</span>
                <span className="friends__user">@{r.user.username} · {t("friends.waiting")}</span>
              </span>
              <span className="friends__actions">
                <button type="button" className="widget__btn" disabled={busy === r.id} onClick={async () => (await confirm({ title: t("confirm.cancelRequestTitle"), body: t("confirm.cancelRequest", { name: r.user.name }), confirmLabel: t("friends.cancelRequest") })) && run(r.id, () => friends.removeRequest(r.id))}>
                  {t("friends.cancelRequest")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------- 追加 ---------- */

function AddFriend({ token, friends }: { token: string; friends: FriendsState }) {
  const { t } = usePreferences();
  const inputId = useId();
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<MessageKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    let alive = true;
    getInviteCode(token).then(
      (c) => alive && setCode(c),
      (err) => alive && setCodeError(friendsErrorKey(err)),
    );
    return () => {
      alive = false;
    };
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = username.trim().replace(/^@/, "");
    if (!name) return setResult({ ok: false, text: t("friends.errorUsernameRequired") });
    setBusy(true);
    setResult(null);
    try {
      const r = await friends.request(name);
      setResult({
        ok: true,
        text: r.status === "accepted" ? t("friends.becameFriends", { name: r.user.name }) : t("friends.requested", { name: r.user.name }),
      });
      setUsername("");
    } catch (err) {
      setResult({ ok: false, text: t(friendsErrorKey(err)) });
    } finally {
      setBusy(false);
    }
  };

  const url = code ? inviteUrl(code) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCodeError("friends.copyFailed");
    }
  };
  const reset = async () => {
    setConfirmReset(false);
    try {
      setCode(await resetInviteCode(token));
      setCopied(false);
    } catch (err) {
      setCodeError(friendsErrorKey(err));
    }
  };

  return (
    <div className="friends__section-wrap">
      <h3 className="friends__h">{t("friends.addByName")}</h3>
      <form className="friends__add" onSubmit={submit}>
        <label htmlFor={inputId} className="friends__label">
          {t("friends.usernameLabel")}
        </label>
        <div className="friends__add-row">
          <span className="friends__at" aria-hidden="true">
            @
          </span>
          <input
            id={inputId}
            className="friends__input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t("friends.usernamePlaceholder")}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={64}
          />
          <button type="submit" className="widget__btn widget__btn--primary" disabled={busy}>
            {t("friends.sendRequest")}
          </button>
        </div>
        {result && (
          <p className={`friends__msg${result.ok ? " friends__msg--ok" : " friends__msg--error"}`} role={result.ok ? "status" : "alert"}>
            {result.text}
          </p>
        )}
      </form>

      <h3 className="friends__h">{t("friends.addByUrl")}</h3>
      <p className="friends__note">{t("friends.urlNote")}</p>
      {codeError && (
        <p className="friends__msg friends__msg--error" role="alert">
          {t(codeError)}
        </p>
      )}
      <div className="friends__url">
        <input className="friends__input friends__url-input" readOnly value={url} aria-label={t("friends.yourUrl")} onFocus={(e) => e.target.select()} />
        <button type="button" className="widget__btn widget__btn--primary" onClick={copy} disabled={!code}>
          {copied ? t("friends.copied") : t("friends.copy")}
        </button>
      </div>
      {confirmReset ? (
        <div className="friends__confirm" role="group" aria-label={t("friends.resetUrl")}>
          <p>{t("friends.resetConfirm")}</p>
          <div className="friends__actions">
            <button type="button" className="widget__btn" onClick={() => setConfirmReset(false)}>
              {t("common.cancel")}
            </button>
            <button type="button" className="widget__btn widget__btn--danger" onClick={reset}>
              {t("friends.resetUrl")}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="friends__link-btn" onClick={() => setConfirmReset(true)} disabled={!code}>
          {t("friends.resetUrl")}
        </button>
      )}
    </div>
  );
}

/* ---------- チャット ---------- */

function ChatView({
  myId,
  friend,
  friends,
  onBack,
  onClose,
}: {
  token: string;
  myId: string;
  friend: Friend;
  friends: FriendsState;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = usePreferences();
  const time = useTimeFormat();
  const conv = friends.conversations[friend.id];
  const messages = conv?.messages ?? [];
  const [text, setText] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const prevFirst = useRef<string | null>(null);
  const prevHeight = useRef(0);

  useEffect(() => inputRef.current?.focus(), [friend.id]);

  // 新しいメッセージが来たら一番下へ（上を読んでいるときは動かさない）。前のメッセージを読み込んだら位置を保つ
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const first = messages[0]?.id ?? null;
    if (prevFirst.current && first !== prevFirst.current && prevHeight.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevFirst.current = first;
    prevHeight.current = el.scrollHeight;
  }, [messages]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    stick.current = true;
    try {
      await friends.send(friend.id, body);
      setText("");
    } catch (err) {
      setError(friendsErrorKey(err));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 日本語の変換中の Enter では送らない
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  // 自分の最後の既読メッセージに「既読」を出す
  const lastRead = [...messages].reverse().find((m) => m.from === myId && m.read)?.id;

  return (
    <>
      <header className="ai-chat__head friends__chat-head">
        <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={onBack} aria-label={t("friends.back")}>
          ‹
        </button>
        <Avatar name={friend.name} small />
        <span className="friends__who">
          <span className="friends__name">{friend.name}</span>
          <span className="friends__user">@{friend.username}</span>
        </span>
        <button type="button" className="ai-chat__head-btn" onClick={() => setConfirmRemove((v) => !v)} aria-expanded={confirmRemove}>
          {t("friends.unfriend")}
        </button>
        <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={onClose} aria-label={t("common.close")}>
          ×
        </button>
      </header>
      {confirmRemove && (
        <div className="friends__confirm friends__confirm--bar" role="group" aria-label={t("friends.unfriend")}>
          <p>{t("friends.unfriendConfirm", { name: friend.name })}</p>
          <div className="friends__actions">
            <button type="button" className="widget__btn" onClick={() => setConfirmRemove(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="widget__btn widget__btn--danger"
              onClick={() => friends.unfriend(friend.id).catch((err) => setError(friendsErrorKey(err)))}
            >
              {t("friends.unfriend")}
            </button>
          </div>
        </div>
      )}

      <ol
        ref={listRef}
        className="friends__messages"
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {conv?.more && (
          <li className="friends__older">
            <button type="button" className="friends__link-btn" onClick={() => friends.loadOlder(friend.id)} disabled={conv.loading}>
              {t("friends.loadOlder")}
            </button>
          </li>
        )}
        {!conv || (conv.loading && !messages.length) ? (
          <li className="friends__none">{t("friends.loading")}</li>
        ) : messages.length === 0 ? (
          <li className="friends__none friends__none--center">{t("friends.chatEmpty", { name: friend.name })}</li>
        ) : (
          messages.map((m) => {
            const mine = m.from === myId;
            return (
              <li key={m.id} className={`friends__turn${mine ? " friends__turn--mine" : ""}`}>
                <div className={`ai-chat__msg ${mine ? "ai-chat__msg--user" : "ai-chat__msg--assistant"}`}>{m.body}</div>
                <span className="friends__time">
                  {mine && m.id === lastRead && <span className="friends__read">{t("friends.read")}</span>}
                  <time dateTime={m.at}>{time(m.at)}</time>
                </span>
              </li>
            );
          })
        )}
      </ol>

      {error && (
        <p className="friends__msg friends__msg--error friends__msg--chat" role="alert">
          {t(error)}
        </p>
      )}
      <form
        className="ai-chat__form friends__form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          ref={inputRef}
          className="ai-chat__input"
          rows={1}
          value={text}
          maxLength={MAX_MESSAGE}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t("friends.messagePlaceholder", { name: friend.name })}
          aria-label={t("friends.messageLabel", { name: friend.name })}
        />
        <button type="submit" className="ai-chat__send" disabled={!text.trim() || sending} aria-label={t("friends.send")}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </form>
      <p className="ai-chat__note">{t("friends.enterNote")}</p>
    </>
  );
}

/* ---------- 共通 ---------- */

/** 今日なら時刻だけ、それより前なら日付も */
function useTimeFormat() {
  const { language } = usePreferences();
  const locale = language === "ja" ? "ja-JP" : "en-US";
  return (iso: string) => {
    const d = new Date(iso);
    const today = new Date().toDateString() === d.toDateString();
    return new Intl.DateTimeFormat(locale, today ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
  };
}

export function Avatar({ name, small }: { name: string; small?: boolean }) {
  return (
    <span className={`friends__avatar${small ? " friends__avatar--small" : ""}`} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase() ?? "?"}
    </span>
  );
}

function PeopleIcon() {
  return (
    <svg className="ai-chat__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5" />
      <circle cx="17" cy="9" r="2.6" />
      <path d="M17 14.6c2.4.2 4.1 1.8 4.5 4.4" />
    </svg>
  );
}
