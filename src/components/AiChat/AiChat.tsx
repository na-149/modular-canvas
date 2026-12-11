import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { ChatError, ChatMessage, Choices, streamChat, Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import ChatWidgetItem, { CanvasDropTarget, ViewportPoint } from "./ChatWidgetItem";
import { describeWidget, initialWidgetState } from "./Widgets";
import "./AiChat.css";

interface AiChatProps {
  token: string;
  /** ログインが切れていたとき（ログイン画面へ戻す） */
  onLoginRequired: () => void;
  /** ウィジェットをキャンバスに置く（at があればその位置に）。失敗したら理由の文言のキーを返す */
  onPlaceWidget: (widget: Widget, state: WidgetState, at?: ViewportPoint) => Promise<MessageKey | null>;
  /** チャットのウィジェットをキャンバスへドラッグするための、キャンバスとのつなぎ */
  canvasDrop: CanvasDropTarget;
  /** パネルが開いているか（お気に入りのパネルと同時に開かないよう、HomePage が持つ） */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 開いているシート（AI はこのシートのウィジェットを見て答える） */
  sheetId: string | null;
}

/** チャットの中のウィジェット。中身（メモの文など）はキャンバスに置くときに一緒に渡す */
interface ChatWidget {
  widget: Widget;
  state: WidgetState;
}

/** 画面に出す会話の 1 件。AI の返事にはウィジェットが付くことがある */
interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
  widgets: ChatWidget[];
  /** AI が「どれのことですか？」と聞いたときの候補。押すとその文で返事する */
  choices?: Choices;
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

/** サーバーに送る形にする（ウィジェットと候補は短い説明に置き換える） */
const toApi = (messages: Message[]): ChatMessage[] =>
  messages.map((m) => ({
    role: m.role,
    content: [
      m.content.trim(),
      ...m.widgets.map((w) => describeWidget(w.widget)),
      m.choices ? `[Asked the user to choose: ${m.choices.question} Options: ${m.choices.options.join(" / ")}]` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  }));

/**
 * 上部バーの AI チャット。バーにはボタンだけを置き、押すと右側にチャットのパネルが開く。
 * 「〇〇を作って」と頼むと、AI が作ったウィジェットがチャットの中に届き、そのまま使える。
 * Esc・「×」・もう一度ボタンを押すと閉じる。会話はこのタブを開いているあいだだけ残る。
 */
export default function AiChat({ token, onLoginRequired, onPlaceWidget, canvasDrop, open, onOpenChange: setOpen, sheetId }: AiChatProps) {
  const sheetRef = useRef(sheetId);
  useEffect(() => {
    sheetRef.current = sheetId;
  }, [sheetId]);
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
  /** チャットのウィジェットをキャンバスへドラッグしているあいだ（パネルを薄くして、後ろのキャンバスを見せる） */
  const [dragging, setDragging] = useState(false);

  // 開いたら入力欄へ
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // 新しい文やウィジェットが届いたら一番下まで送る
  const lastMessage = messages[messages.length - 1];
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, lastMessage?.content, lastMessage?.widgets.length, lastMessage?.choices, error, open]);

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
              widgets: [...m.widgets, { widget, state: initialWidgetState(widget) }],
            })),
          onChoices: (choices) => updateReply((m) => ({ ...m, choices })),
        },
        controller.signal,
        sheetRef.current,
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
          className={`ai-chat${dragging ? " ai-chat--dragging" : ""}`}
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
              const last = i === messages.length - 1;
              const waiting = streaming && last && !m.content && m.widgets.length === 0 && !m.choices;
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
                    <ChatWidgetItem
                      key={j}
                      widget={w.widget}
                      state={w.state}
                      onWidgetChange={(widget) => updateWidget(m.id, j, { widget })}
                      onPlaceWidget={onPlaceWidget}
                      canvasDrop={canvasDrop}
                      onDraggingChange={setDragging}
                    />
                  ))}
                  {m.choices && (
                    <div className="ai-chat__choices" role="group" aria-label={m.choices.question}>
                      <p className="ai-chat__choices-question">{m.choices.question}</p>
                      <div className="ai-chat__choices-options">
                        {m.choices.options.map((option) => (
                          <button
                            key={option}
                            type="button"
                            className="ai-chat__choice"
                            onClick={() => send(option)}
                            // 答えたあと（次の会話が始まったあと）は押せない
                            disabled={!last || streaming}
                          >
                            {option}
                          </button>
                        ))}
                      </div>
                      {last && !streaming && <p className="ai-chat__choices-hint">{t("chat.choicesHint")}</p>}
                    </div>
                  )}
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

