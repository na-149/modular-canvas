/**
 * 上部バーの AI チャット API（server/src/chat.js）。
 * 返事は 1 行 1 つの JSON で少しずつ届くので、届いた分から onText に渡す。
 * エラーは ChatError の code で表し、画面が今の言語で文言を出す。
 */
import type { Language } from "../i18n/messages";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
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

type StreamEvent = { type: "text"; text: string } | { type: "done" } | { type: "error"; code: string };

export async function streamChat(
  token: string,
  messages: ChatMessage[],
  language: Language,
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages, language }),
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
    if (event.type === "text") onText(event.text);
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
