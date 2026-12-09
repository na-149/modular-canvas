import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { ChatError, ChatMessage, streamChat, Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import WidgetCard, { describeWidget, initialWidgetState } from "./Widgets";
import "./AiChat.css";

interface AiChatProps {
  token: string;
  /** ログインが切れていたとき（ログイン画面へ戻す） */
  onLoginRequired: () => void;
  /** ウィジェットをキャンバスに置く。失敗したら理由の文言のキーを返す */
  onPlaceWidget: (widget: Widget, state: WidgetState) => Promise<MessageKey | null>;
  /** パネルが開いているか（お気に入りのパネルと同時に開かないよう、HomePage が持つ） */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** チャットの中のウィジェット。中身（メモの文など）はキャンバスに置くときに一緒に渡す */
interface ChatWidget {
  widget: Widget;
  state: WidgetState;
  place: "idle" | "placing" | "placed";
  placeError: MessageKey | null;
}

/** 画面に出す会話の 1 件。AI の返事にはウィジェットが付くことがある */
interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
  widgets: ChatWidget[];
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

/** 空のときに出す、頼み方の例 */
const EXAMPLES: MessageKey[] = ["chat.example1", "chat.example2", "chat.example3"];

/** サーバーに送る形にする（ウィジェットは短い説明に置き換える） */
const toApi = (messages: Message[]): ChatMessage[] =>
  messages.map((m) => ({
    role: m.role,
    content: [m.content.trim(), ...m.widgets.map((w) => describeWidget(w.widget))].filter(Boolean).join("\n"),
  }));

/**
 * 上部バーの AI チャット。バーにはボタンだけを置き、押すと右側にチャットのパネルが開く。
 * 「〇〇を作って」と頼むと、AI が作ったウィジェットがチャットの中に届き、そのまま使える。
 * Esc・「×」・もう一度ボタンを押すと閉じる。会話はこのタブを開いているあいだだけ残る。
 */
export default function AiChat({ token, onLoginRequired, onPlaceWidget, open, onOpenChange: setOpen }: AiChatProps) {
  const { t, language } = usePreferences();
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const nextId = useRef(0);

  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  // 開いたら入力欄へ
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // 新しい文やウィジェットが届いたら一番下まで送る
  const lastMessage = messages[messages.length - 1];
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, lastMessage?.content, lastMessage?.widgets.length, error, open]);

  // 画面を離れるときは問い合わせを止める
  useEffect(() => () => abortRef.current?.abort(), []);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const send = async (text: string) => {
    text = text.trim();
    if (!text || streaming) return;

    const userMessage: Message = { id: nextId.current++, role: "user", content: text, widgets: [] };
    const replyId = nextId.current++;
    const history = [...messages, userMessage];
    setMessages([...history, { id: replyId, role: "assistant", content: "", widgets: [] }]);
    setDraft("");
    setError(null);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let received = false;
    const updateReply = (change: (m: Message) => Message) => {
      received = true;
      setMessages((prev) => prev.map((m) => (m.id === replyId ? change(m) : m)));
    };

    try {
      await streamChat(
        token,
        toApi(history),
        language,
        {
          onText: (chunk) => updateReply((m) => ({ ...m, content: m.content + chunk })),
          onWidget: (widget) =>
            updateReply((m) => ({
              ...m,
              widgets: [...m.widgets, { widget, state: initialWidgetState(widget), place: "idle", placeError: null }],
            })),
        },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof ChatError && err.status === 401) return onLoginRequired();
      // 途中まで届いた返事は残す。何も届かなかったら送った文ごと取り消す
      if (!received) setMessages((prev) => prev.filter((m) => m.id !== replyId && m.id !== userMessage.id));
      if (!controller.signal.aborted) {
        if (!received) setDraft(text); // 入力欄に戻して、すぐやり直せるようにする
        setError(err instanceof ChatError ? (ERROR_KEYS[err.code] ?? "chat.errorFailed") : "chat.errorFailed");
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      inputRef.current?.focus();
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    send(draft);
  };

  /** チャットの中のウィジェットを 1 つ書き換える */
  const updateWidget = (messageId: number, index: number, change: Partial<ChatWidget>) =>
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, widgets: m.widgets.map((w, i) => (i === index ? { ...w, ...change } : w)) } : m,
      ),
    );

  const place = async (messageId: number, index: number, w: ChatWidget) => {
    updateWidget(messageId, index, { place: "placing", placeError: null });
    const errorKey = await onPlaceWidget(w.widget, w.state);
    updateWidget(messageId, index, errorKey ? { place: "idle", placeError: errorKey } : { place: "placed" });
  };

  const reset = () => {
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    inputRef.current?.focus();
  };

  const panelId = `${uid}-panel`;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`ai-chat-toggle${open ? " ai-chat-toggle--open" : ""}`}
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-controls={panelId}
      >
        <SparkIcon />
        {t("chat.label")}
      </button>

      {open && (
        <section
          id={panelId}
          className="ai-chat"
          aria-label={t("chat.label")}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
        >
          <header className="ai-chat__head">
            <span className="ai-chat__title">
              <SparkIcon />
              {t("chat.label")}
            </span>
            {messages.length > 0 && (
              <button type="button" className="ai-chat__head-btn" onClick={reset}>
                {t("chat.newChat")}
              </button>
            )}
            <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
              ×
            </button>
          </header>

          <div ref={listRef} className="ai-chat__list" role="log" aria-busy={streaming}>
            {messages.length === 0 && !error && (
              <div className="ai-chat__empty">
                <p>{t("chat.emptyTitle")}</p>
                <ul>
                  {EXAMPLES.map((key) => (
                    <li key={key}>
                      <button type="button" className="ai-chat__example" onClick={() => send(t(key))}>
                        {t(key)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {messages.map((m, i) => {
              const waiting = streaming && i === messages.length - 1 && !m.content && m.widgets.length === 0;
              return (
                <div key={m.id} className={`ai-chat__turn ai-chat__turn--${m.role}`}>
                  {(m.content || waiting) && (
                    <div className={`ai-chat__msg ai-chat__msg--${m.role}`}>
                      {m.content ||
                        (waiting && (
                          <span className="ai-chat__typing" aria-label={t("chat.thinking")}>
                            <span />
                            <span />
                            <span />
                          </span>
                        ))}
                    </div>
                  )}
                  {m.widgets.map((w, j) => (
                    <div key={j}>
                      <WidgetCard
                        widget={w.widget}
                        state={w.state}
                        onStateChange={(state) => updateWidget(m.id, j, { state })}
                        onWidgetChange={(widget) => updateWidget(m.id, j, { widget })}
                      />
                      <div className="ai-chat__place">
                        {w.placeError && (
                          <span className="ai-chat__place-error" role="alert">
                            {t(w.placeError)}
                          </span>
                        )}
                        {w.place === "placed" ? (
                          <span className="ai-chat__place-done" role="status">
                            ✓ {t("chat.placed")}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="widget__btn"
                            onClick={() => place(m.id, j, w)}
                            disabled={w.place === "placing"}
                          >
                            {w.place === "placing" ? t("chat.placing") : t("chat.place")}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}

            {error && (
              <p className="ai-chat__error" role="alert">
                {t(error)}
              </p>
            )}
          </div>

          <form className="ai-chat__form" onSubmit={onSubmit}>
            <textarea
              ref={inputRef}
              className="ai-chat__input"
              value={draft}
              rows={1}
              maxLength={MAX_CHARS}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter で送る。Shift+Enter は改行、日本語の変換を確定する Enter はそのまま
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(draft);
                }
              }}
              placeholder={t("chat.placeholder")}
              aria-label={t("chat.placeholder")}
              enterKeyHint="send"
            />
            {streaming ? (
              <button
                type="button"
                className="ai-chat__send"
                onClick={() => abortRef.current?.abort()}
                aria-label={t("chat.stop")}
                title={t("chat.stop")}
              >
                <StopIcon />
              </button>
            ) : (
              <button type="submit" className="ai-chat__send" disabled={!draft.trim()} aria-label={t("chat.send")} title={t("chat.send")}>
                <SendIcon />
              </button>
            )}
          </form>
          <p className="ai-chat__note">{t("chat.note")}</p>
        </section>
      )}
    </>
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
