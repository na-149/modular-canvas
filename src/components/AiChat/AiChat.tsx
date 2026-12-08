import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { ChatError, ChatMessage, streamChat } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import "./AiChat.css";

interface AiChatProps {
  token: string;
  /** ログインが切れていたとき（ログイン画面へ戻す） */
  onLoginRequired: () => void;
}

const ERROR_KEYS: Record<string, MessageKey> = {
  ai_not_configured: "chat.errorNotConfigured",
  too_many_requests: "chat.errorTooMany",
  ai_busy: "chat.errorBusy",
  ai_refused: "chat.errorRefused",
  ai_too_long: "chat.errorTooLong",
  invalid_message: "chat.errorTooLong",
  network: "common.networkError",
};

/** 入力欄の最大文字数（server/src/chat.js の MAX_MESSAGE_CHARS と同じ） */
const MAX_CHARS = 4000;

/**
 * 上部バーの中の AI チャット。
 * バーには入力欄だけを置き、会話はその真下に開くパネルに出す（キャンバスには何も残さない）。
 * Esc・「×」・パネルの外を押すと閉じる。会話はこのタブを開いているあいだだけ残る。
 */
export default function AiChat({ token, onLoginRequired }: AiChatProps) {
  const { t, language } = usePreferences();
  const uid = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [open, setOpen] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  // 外を押したら閉じる
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // 新しい文が届いたら一番下まで送る
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, error, open]);

  // 画面を離れるときは問い合わせを止める
  useEffect(() => () => abortRef.current?.abort(), []);

  const close = () => {
    setOpen(false);
    inputRef.current?.focus();
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || streaming) return;

    const history: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setDraft("");
    setError(null);
    setOpen(true);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let received = false;
    const append = (chunk: string) => {
      received = true;
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        return [...prev.slice(0, -1), { ...last, content: last.content + chunk }];
      });
    };

    try {
      await streamChat(token, history, language, append, controller.signal);
    } catch (err) {
      if (err instanceof ChatError && err.status === 401) return onLoginRequired();
      // 途中まで届いた返事は残す。何も届かなかったら送った文ごと取り消す
      if (!received) setMessages((prev) => prev.slice(0, -2));
      if (!controller.signal.aborted) {
        if (!received) setDraft(text); // 入力欄に戻して、すぐやり直せるようにする
        setError(err instanceof ChatError ? (ERROR_KEYS[err.code] ?? "chat.errorFailed") : "chat.errorFailed");
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  };

  const stop = () => abortRef.current?.abort();

  const reset = () => {
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    inputRef.current?.focus();
  };

  const panelId = `${uid}-panel`;
  const hasContent = messages.length > 0 || error !== null;

  return (
    <div
      ref={rootRef}
      className="ai-chat"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <form className="ai-chat__bar" onSubmit={send} role="search" aria-label={t("chat.label")}>
        <SparkIcon />
        <input
          ref={inputRef}
          className="ai-chat__input"
          value={draft}
          maxLength={MAX_CHARS}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => hasContent && setOpen(true)}
          onClick={() => hasContent && setOpen(true)}
          placeholder={t("chat.placeholder")}
          aria-label={t("chat.placeholder")}
          aria-expanded={open && hasContent}
          aria-controls={panelId}
          autoComplete="off"
          enterKeyHint="send"
        />
        {streaming ? (
          <button type="button" className="ai-chat__send" onClick={stop} aria-label={t("chat.stop")} title={t("chat.stop")}>
            <StopIcon />
          </button>
        ) : (
          <button
            type="submit"
            className="ai-chat__send"
            disabled={!draft.trim()}
            aria-label={t("chat.send")}
            title={t("chat.send")}
          >
            <SendIcon />
          </button>
        )}
      </form>

      {open && hasContent && (
        <section id={panelId} className="ai-chat__panel" aria-label={t("chat.label")}>
          <header className="ai-chat__head">
            <span className="ai-chat__title">{t("chat.label")}</span>
            <button type="button" className="ai-chat__head-btn" onClick={reset}>
              {t("chat.newChat")}
            </button>
            <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
              ×
            </button>
          </header>

          <div ref={listRef} className="ai-chat__list" role="log" aria-busy={streaming}>
            {messages.map((m, i) => (
              <div key={i} className={`ai-chat__msg ai-chat__msg--${m.role}`}>
                {m.content ||
                  (streaming && i === messages.length - 1 ? (
                    <span className="ai-chat__typing" aria-label={t("chat.thinking")}>
                      <span />
                      <span />
                      <span />
                    </span>
                  ) : null)}
              </div>
            ))}
            {error && (
              <p className="ai-chat__error" role="alert">
                {t(error)}
              </p>
            )}
          </div>

          <p className="ai-chat__note">{t("chat.note")}</p>
        </section>
      )}
    </div>
  );
}

function SparkIcon() {
  return (
    <svg className="ai-chat__icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"
        fill="currentColor"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
    </svg>
  );
}
