/**
 * 上部バーの AI チャット API（server/src/chat.js）。
 * 返事は 1 行 1 つの JSON で少しずつ届くので、届いた分から onText / onWidget に渡す。
 * エラーは ChatError の code で表し、画面が今の言語で文言を出す。
 */
import type { Language } from "../i18n/messages";

/** サーバーに送る会話の 1 件 */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * AI が作ったウィジェット（server/src/widgets.js の normalizeWidget と同じ形）。
 * ? の付いた項目はウィジェットの設定（⚙）で変えるもので、省略したときは Widgets.tsx の既定値になる。
 */
export type PartWidget =
  | { kind: "clock"; title: string; timeZone?: string; showSeconds?: boolean; hour12?: boolean; showDate?: boolean }
  | { kind: "timer"; title: string; seconds: number; sound?: boolean }
  | { kind: "memo"; title: string; text: string; fontSize?: "small" | "medium" | "large" }
  | { kind: "todo"; title: string; items: string[]; hideDone?: boolean }
  | { kind: "counter"; title: string; start: number; step: number; min?: number; max?: number }
  // sources: キャンバスのウィジェットの番号。その中身を枠の中の window.widget.sources で読む
  | { kind: "custom"; title: string; html: string; sources?: string[] }
  // サイト管理ウィジェット（管理者だけ）
  | { kind: "admin_logs"; title: string; minLevel: "info" | "warn" | "error" }
  | { kind: "admin_logins"; title: string; onlyFailures: boolean }
  | { kind: "admin_users"; title: string };

/** まとめたウィジェット（キャンバスで重ねて作る。中に group は入らない） */
export interface GroupWidget {
  kind: "group";
  title: string;
  items: PartWidget[];
}

/**
 * ウィジェットの形（server/src/widgets.js の WIDGET_SHAPES と同じ）。省略したときは rect（今までの角の少し丸い四角）。
 * まとめたウィジェットでは全体にだけ付ける（中のウィジェットには付けない）
 */
export type WidgetShape = "rect" | "rounded" | "sharp" | "circle" | "ellipse";

export type Widget = (PartWidget | GroupWidget) & { shape?: WidgetShape };

/**
 * 使っているうちに変わるウィジェットの中身（キャンバスに置くと保存される）。
 *   memo → { text } / todo → { items } / counter → { value } / custom → { data }（AI が書いた HTML が保存した値）
 *   group → { parts } / それ以外 → null
 */
export interface TodoEntry {
  text: string;
  done: boolean;
}
export type PartState = { text: string } | { items: TodoEntry[] } | { value: number } | { data: unknown } | null;
/** まとめたウィジェットは、中のそれぞれの中身を parts に並べる */
export type WidgetState = PartState | { parts: PartState[] };

/** AI が「どれのことですか？」と聞くときの候補（2〜3 個） */
export interface Choices {
  question: string;
  options: string[];
}

export interface StreamHandlers {
  onText: (text: string) => void;
  onWidget: (widget: Widget) => void;
  onChoices: (choices: Choices) => void;
}

/**
 * code の例: login_required / ai_not_configured / invalid_message / too_many_requests /
 *   ai_auth_failed / ai_busy / ai_unreachable / ai_refused / ai_too_long / ai_failed / network
 */
export class ChatError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
  ) {
    super(code);
    this.name = "ChatError";
  }
}

type StreamEvent =
  | { type: "text"; text: string }
  | { type: "widget"; widget: Widget }
  | ({ type: "choices" } & Choices)
  | { type: "done" }
  | { type: "error"; code: string };

export async function streamChat(
  token: string,
  messages: ChatMessage[],
  language: Language,
  handlers: StreamHandlers,
  signal: AbortSignal,
  /** 開いているシート（AI はこのシートのウィジェットを見て答える） */
  sheetId: string | null = null,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages, language, sheetId }),
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new ChatError("network", 0);
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ChatError(data.code ?? "ai_failed", res.status);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  let finished = false;
  const handle = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as StreamEvent;
    if (event.type === "text") handlers.onText(event.text);
    else if (event.type === "widget") handlers.onWidget(event.widget);
    else if (event.type === "choices") handlers.onChoices({ question: event.question, options: event.options });
    else if (event.type === "error") throw new ChatError(event.code, res.status);
    else finished = true;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += value;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      lines.forEach(handle);
    }
    handle(buffered);
  } catch (err) {
    if (err instanceof ChatError || signal.aborted) throw err;
    throw new ChatError("network", 0);
  }
  // 「おわり」が届く前に切れた
  if (!finished) throw new ChatError("network", 0);
}
