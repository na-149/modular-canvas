/**
 * 上部バーの AI チャット（/api/chat）。Gemini API に中継し、返事を少しずつ画面へ流す。
 *
 *   POST /api/chat   { messages: [{ role: "user" | "assistant", content: "..." }, ...], language: "ja" | "en" }
 *
 * 返事は 1 行 1 つの JSON（NDJSON）で順に送る:
 *   { "type": "text", "text": "..." }   返事の続き
 *   { "type": "widget", "widget": {...} } AI が作ったウィジェット（中身は widgets.js）
 *   { "type": "done" }                  おわり
 *   { "type": "error", "code": "..." }  途中で失敗した（code は画面が自分の言語で説明を出すための目印）
 * 始まる前の失敗は、ふつうの JSON エラー { code, message } で返す。
 *
 * API キーは .env の GEMINI_API_KEY（compose.yaml がバックエンドに渡す）。モデルは GEMINI_MODEL で変えられる。
 * 会話はサーバーには残さない（画面が毎回それまでの会話を送る）。
 */
import express from "express";
import jwt from "jsonwebtoken";
import { ApiError, GoogleGenAI } from "@google/genai";
import { log } from "./logger.js";
import { ADMIN_WIDGET_PROMPT, NON_ADMIN_WIDGET_PROMPT, normalizeWidget, WIDGET_PROMPT, widgetTool } from "./widgets.js";
import { userIsAdmin } from "./admin.js";

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
/**
 * MODEL が混み合っている（503）・使える量を超えた（429）ときに、順に試すモデル。
 * 新しいモデルほど混みやすいので、少し前のモデルに逃がす。
 */
const FALLBACK_MODELS = ["gemini-3.7-flash", "gemini-3.5-flash"];
const MODELS = [MODEL, ...FALLBACK_MODELS.filter((m) => m !== MODEL)];

/** 次のモデルで試し直す価値のあるエラーか */
const shouldTryNextModel = (err) => err instanceof ApiError && (err.status === 503 || err.status === 429);

/**
 * 混み合っていたモデルを、しばらく試さずに飛ばす時間。
 * 毎回「混み合っています」の返事を待ってから次のモデルに移ると、そのぶん返事が遅くなるため。
 */
const BUSY_SKIP_MS = 2 * 60 * 1000;
/** モデル名 → この時刻までは飛ばす（メモリ上。再起動で消える） */
const busyUntil = new Map();

/** 今試すモデルの順番。混み合っていたモデルは後ろに回す（全部混んでいたら元の順番のまま） */
function modelsToTry() {
  const now = Date.now();
  const ready = MODELS.filter((m) => (busyUntil.get(m) ?? 0) <= now);
  const busy = MODELS.filter((m) => !ready.includes(m));
  return [...ready, ...busy];
}

/**
 * 考える量（Gemini 3 の thinking_level）。Gemini 3 は答える前に考える時間をとり、既定では長く考えるので返事が遅い。
 * チャットの短い返事には low で十分なので、既定を low にする（.env の GEMINI_THINKING_LEVEL で変えられる。
 * low / medium / high。off にするとモデルの既定のまま）。minimal は gemini-3.8-flash では使えない。
 */
const THINKING_LEVEL = (process.env.GEMINI_THINKING_LEVEL || "low").toLowerCase();
/** thinking_level を受け付けなかったモデル（そのモデルでは以後つけない） */
const noThinkingConfig = new Set();

const thinkingConfigFor = (model) =>
  THINKING_LEVEL === "off" || noThinkingConfig.has(model) ? undefined : { thinkingLevel: THINKING_LEVEL.toUpperCase() }; // SDK の ThinkingLevel と同じ大文字（LOW など）

/** thinking_level の指定が原因で断られたか */
const isThinkingConfigError = (err) => err instanceof ApiError && err.status === 400 && /thinking/i.test(err.message ?? "");
/** 一度に送れる会話の長さ（費用と悪用の対策） */
const MAX_MESSAGES = 40;
/** 利用者が書く文の長さ。AI の返事は長くなることがあるので、会話に戻すときの上限を別にする */
const MAX_MESSAGE_CHARS = 4000;
const MAX_REPLY_CHARS = 20000;
/** 1 人が 1 分間に送れる回数 */
const MAX_REQUESTS_PER_MINUTE = 10;
/** 1 回の返事で作れるウィジェットの数 */
const MAX_WIDGETS_PER_REPLY = 3;

const SYSTEM_PROMPT = `You are the assistant built into "Modular Canvas", a web app.
The user is talking to you through a chat panel opened from the app's top bar, so keep answers short and easy to read in a narrow panel.
Write plain text. Short lists are fine, but avoid headings, tables and long code blocks unless the user asks for them.
If you don't know something about this app, say so instead of guessing.`;

const LANGUAGE_NOTE = {
  ja: "Reply in Japanese unless the user writes in another language.",
  en: "Reply in English unless the user writes in another language.",
};

/** 安全のための判定で返事が止められたときの理由（Gemini の finishReason） */
const BLOCKED_REASONS = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"]);

/** ユーザー番号ごとの、直近 1 分間に送った時刻（メモリ上。再起動で消える） */
const recentRequests = new Map();

function tooManyRequests(userId) {
  const now = Date.now();
  const times = (recentRequests.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (times.length >= MAX_REQUESTS_PER_MINUTE) {
    recentRequests.set(userId, times);
    return true;
  }
  times.push(now);
  recentRequests.set(userId, times);
  return false;
}

/** 送られてきた会話を確かめる。おかしければ null */
function readMessages(body) {
  const messages = body?.messages;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) return null;
  for (const [i, m] of messages.entries()) {
    const role = i % 2 === 0 ? "user" : "assistant"; // user から始まり、交互に並ぶ
    if (m?.role !== role || typeof m.content !== "string") return null;
    if (!m.content.trim() || m.content.length > (role === "user" ? MAX_MESSAGE_CHARS : MAX_REPLY_CHARS)) return null;
  }
  if (messages.at(-1).role !== "user") return null;
  // Gemini では AI 側の発言は "model"
  return messages.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] }));
}

/** Gemini API のエラーを、画面に渡す code に置き換える */
function errorCode(err) {
  if (err instanceof ApiError) {
    if (err.status === 401 || err.status === 403) return "ai_auth_failed";
    if (err.status === 429 || err.status === 503) return "ai_busy"; // 使える量を超えた・混み合っている
    return "ai_failed";
  }
  if (err instanceof TypeError) return "ai_unreachable"; // fetch がつながらなかった
  return "ai_failed";
}

let client = null;

export function chatRouter(jwtSecret) {
  const router = express.Router();

  // ログイン中のユーザーだけを通す
  router.use((req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
    try {
      const payload = jwt.verify(token ?? "", jwtSecret);
      if (payload.purpose) throw new Error("not a login token"); // 本人確認用のトークンでは使えない
      req.userId = String(payload.sub);
      req.username = `ユーザー番号 ${req.userId}`;
      next();
    } catch {
      res.status(401).json({ code: "login_required", message: "ログインし直してください" });
    }
  });

  router.post("/", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ code: "ai_not_configured", message: "AI チャットは設定されていません（GEMINI_API_KEY）" });
    }
    const contents = readMessages(req.body);
    if (!contents) return res.status(400).json({ code: "invalid_message", message: "メッセージの形が正しくありません" });
    if (tooManyRequests(req.userId)) {
      return res.status(429).json({ code: "too_many_requests", message: "少し待ってから送ってください" });
    }

    client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    // 管理者には、サイト管理ウィジェットも作れる道具を渡す
    const admin = await userIsAdmin(req.userId);
    const language = req.body.language === "en" ? "en" : "ja";

    // 画面を閉じるなどで接続が切れたら、Gemini への問い合わせも止める
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });

    const send = (obj) => res.write(`${JSON.stringify(obj)}\n`);
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      res.status(200).set({
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no", // 途中のプロキシにためこませない
      });
      res.flushHeaders();
    };

    const startedAt = Date.now();
    let firstOutputMs = null; // 最初の文かウィジェットが届くまでの時間（遅さを調べるためにログに出す）
    try {
      const systemInstruction = [SYSTEM_PROMPT, WIDGET_PROMPT, admin ? ADMIN_WIDGET_PROMPT : NON_ADMIN_WIDGET_PROMPT, LANGUAGE_NOTE[language]]
        .filter(Boolean)
        .join("\n");
      const open = (model) =>
        client.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [widgetTool({ admin })],
            thinkingConfig: thinkingConfigFor(model),
            abortSignal: controller.signal,
          },
        });

      // 返事を書き始める前のエラーなら、次のモデルで試し直す
      let stream;
      let model;
      const candidates = modelsToTry();
      for (const [i, candidate] of candidates.entries()) {
        model = candidate;
        try {
          try {
            stream = await open(model);
          } catch (err) {
            // このモデルが thinking_level を受け付けなかったら、つけずに試し直す（以後もつけない）
            if (!isThinkingConfigError(err) || !thinkingConfigFor(model)) throw err;
            log.warn(`AI チャット: ${model} は thinking_level「${THINKING_LEVEL}」を使えないため、指定せずに試します`);
            noThinkingConfig.add(model);
            stream = await open(model);
          }
          busyUntil.delete(model);
          break;
        } catch (err) {
          if (shouldTryNextModel(err)) busyUntil.set(model, Date.now() + BUSY_SKIP_MS);
          if (i === candidates.length - 1 || !shouldTryNextModel(err) || controller.signal.aborted) throw err;
          log.warn(`AI チャット: ${model} が混み合っているため ${candidates[i + 1]} で試します（${err.status}。しばらくは ${model} を後回しにします）`);
        }
      }

      let finishReason;
      let blocked = false;
      let usage;
      let produced = false; // 文かウィジェットを 1 つでも送ったか
      const widgets = [];
      for await (const chunk of stream) {
        if (chunk.promptFeedback?.blockReason) blocked = true;
        finishReason = chunk.candidates?.[0]?.finishReason ?? finishReason;
        usage = chunk.usageMetadata ?? usage;
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (typeof part.text === "string" && part.text && !part.thought) {
            firstOutputMs ??= Date.now() - startedAt;
            start();
            send({ type: "text", text: part.text });
            produced = true;
          }
          if (part.functionCall?.name === "create_widget" && widgets.length < MAX_WIDGETS_PER_REPLY) {
            const widget = normalizeWidget(part.functionCall.args, { admin });
            if (!widget) {
              log.warn(`AI チャット: 使えないウィジェットが届いたので捨てました: ${req.username}`);
              continue;
            }
            firstOutputMs ??= Date.now() - startedAt;
            start();
            send({ type: "widget", widget });
            widgets.push(widget.kind);
            produced = true;
          }
        }
      }

      start();
      if (blocked || BLOCKED_REASONS.has(finishReason)) send({ type: "error", code: "ai_refused" });
      else if (finishReason === "MAX_TOKENS") send({ type: "error", code: "ai_too_long" });
      else if (!produced) send({ type: "error", code: "ai_failed" });
      else send({ type: "done" });
      log.info(
        `AI チャット: ${req.username}（${model}、最初の返事まで ${firstOutputMs ?? "?"} ms・全体 ${Date.now() - startedAt} ms、` +
          `入力 ${usage?.promptTokenCount ?? "?"} / 考えた ${usage?.thoughtsTokenCount ?? 0} / 出力 ${usage?.candidatesTokenCount ?? "?"} トークン` +
          `${widgets.length ? `、ウィジェット ${widgets.join("・")}` : ""}）`,
      );
    } catch (err) {
      if (controller.signal.aborted || res.destroyed) return; // 利用者が止めた
      const code = errorCode(err);
      log.warn(`AI チャットに失敗しました: ${req.username}（${code}: ${err.message}）`);
      if (started) send({ type: "error", code });
      else return res.status(code === "ai_busy" ? 503 : 502).json({ code, message: "AI から返事をもらえませんでした" });
    }
    res.end();
  });

  return router;
}
