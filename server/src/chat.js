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
 * 会話はサーバーには残さない（画面が毎回それまでの会話を送る）。AI が作ったウィジェットだけは履歴に残す（history.js）。
 * 利用者のキャンバス（開いているシート。body の sheetId）にあるウィジェットとその中身は、毎回 DB から読んで AI に渡す
 * （「この記録をグラフにして」に答えるため。AI のウィジェットが読めるのは同じシートのウィジェットだけなので、そのシートに限る）。
 */
import express from "express";
import jwt from "jsonwebtoken";
import { ApiError, GoogleGenAI } from "@google/genai";
import { log } from "./logger.js";
import {
  ADMIN_WIDGET_PROMPT,
  describeCanvas,
  NON_ADMIN_WIDGET_PROMPT,
  normalizeChoices,
  normalizeWidget,
  WIDGET_PROMPT,
  widgetTool,
} from "./widgets.js";
import { DB_TIMEOUT_MS, pool } from "./db.js";
import { userIsAdmin } from "./admin.js";
import { recordWidgetHistory } from "./history.js";

/**
 * 使うモデル。速さを測った結果（2026-12）、新しい gemini-3.8-flash・3.7-flash は混み合っていて
 * 答え始めるまでに 20〜45 秒以上かかることが多く、3.5 系は 0.5〜1 秒ほどで答え始めたので、3.5 系を先にする。
 */
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
/**
 * MODEL が遅い・混み合っている（503）・使える量を超えた（429）ときに、順に試すモデル。速いものから並べる。
 */
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"];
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

/**
 * 最初のモデルがこの時間たっても答え始めなければ、次のモデルにも同時に聞き、先に答え始めた方を使う（遅い方は止める）。
 * Gemini は混み具合で、同じモデルでも答え始めるまでが 1 秒のときも 60 秒のときもあるため。
 * .env の GEMINI_HEDGE_MS で変えられる（0 にすると同時には聞かず、失敗したときだけ次へ移る）。
 */
const HEDGE_MS = process.env.GEMINI_HEDGE_MS === undefined || process.env.GEMINI_HEDGE_MS === "" ? 2500 : Number(process.env.GEMINI_HEDGE_MS);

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

/**
 * モデルに順に聞き、最初に答え始めたものを返す。
 *   ・答え始めるまでに HEDGE_MS かかったら、次のモデルにも同時に聞く
 *   ・混み合っている（503/429）と断られたら、すぐ次のモデルに聞く（そのモデルはしばらく後回し）
 *   ・先に答え始めたモデルが決まったら、ほかは止める
 * どれも答えられなければ、最後のエラーを投げる。
 */
function firstToAnswer(candidates, attempt, signal) {
  return new Promise((resolve, reject) => {
    const running = new Map(); // モデル名 → その問い合わせを止めるための AbortController
    let next = 0;
    let done = false;
    let lastError = null;
    let timer = null;

    const stopOthers = (except) => {
      for (const [m, ac] of running) if (m !== except) ac.abort();
    };
    const fail = (err) => {
      done = true;
      clearTimeout(timer);
      stopOthers(null);
      reject(err);
    };
    const onAbort = () => fail(signal.reason ?? new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });

    const launch = (reason) => {
      if (done || next >= candidates.length) return;
      const model = candidates[next++];
      if (reason) log.warn(`AI チャット: ${reason}ため ${model} にも聞きます`);
      const ac = new AbortController();
      running.set(model, ac);
      clearTimeout(timer);
      if (HEDGE_MS > 0 && next < candidates.length) {
        timer = setTimeout(() => launch(`${model} が ${HEDGE_MS} ms たっても答え始めない`), HEDGE_MS);
      }
      attempt(model, ac.signal).then(
        ({ iterator, first }) => {
          running.delete(model);
          if (done) return void iterator.return?.();
          done = true;
          clearTimeout(timer);
          signal.removeEventListener("abort", onAbort);
          signal.addEventListener("abort", () => ac.abort(), { once: true }); // 利用者が止めたら、使っている問い合わせも止める
          stopOthers(model);
          resolve({ model, iterator, first });
        },
        (err) => {
          running.delete(model);
          if (done) return;
          if (ac.signal.aborted && !signal.aborted) return; // 自分で止めたもの
          lastError = err;
          if (shouldTryNextModel(err)) {
            busyUntil.set(model, Date.now() + BUSY_SKIP_MS);
            if (next < candidates.length) return launch(`${model} が混み合っている（${err.status}）`);
          } else if (running.size === 0) {
            return fail(err); // 混雑ではない失敗（キーの間違いなど）は、ほかが動いていなければそのまま返す
          }
          if (running.size === 0 && next >= candidates.length) fail(lastError);
        },
      );
    };

    launch(null);
  });
}

let client = null;

/**
 * 利用者の、開いているシートのウィジェット（手前のものから）。シートが分からない・読めなかったら null（キャンバスなしで答える）
 */
async function loadCanvas(userId, sheetId) {
  const sheet = Number(sheetId);
  if (!Number.isSafeInteger(sheet)) return null;
  try {
    const [rows] = await pool.query(
      {
        sql: "SELECT id, widget, state FROM canvas_widgets WHERE user_id = ? AND sheet_id = ? ORDER BY z DESC, id DESC",
        timeout: DB_TIMEOUT_MS,
      },
      [userId, sheet],
    );
    const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
    return rows.map((r) => ({ id: String(r.id), widget: parse(r.widget), state: parse(r.state) }));
  } catch (err) {
    log.warn(`AI チャット: キャンバスを読めなかったので、キャンバスの中身なしで答えます（${err.message}）`);
    return null;
  }
}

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
    const [admin, canvas] = await Promise.all([userIsAdmin(req.userId), loadCanvas(req.userId, req.body?.sheetId)]);
    const canvasIds = new Set((canvas ?? []).map((w) => w.id));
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
      const systemInstruction = [SYSTEM_PROMPT, WIDGET_PROMPT, admin ? ADMIN_WIDGET_PROMPT : NON_ADMIN_WIDGET_PROMPT, LANGUAGE_NOTE[language], canvas && describeCanvas(canvas)]
        .filter(Boolean)
        .join("\n");
      const open = (model, signal) =>
        client.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [widgetTool({ admin })],
            thinkingConfig: thinkingConfigFor(model),
            abortSignal: signal,
          },
        });

      /** 1 つのモデルに聞いて、最初のかたまりが届くまで待つ */
      const attempt = async (model, signal) => {
        let stream;
        try {
          stream = await open(model, signal);
        } catch (err) {
          // このモデルが thinking_level を受け付けなかったら、つけずに試し直す（以後もつけない）
          if (!isThinkingConfigError(err) || !thinkingConfigFor(model)) throw err;
          log.warn(`AI チャット: ${model} は thinking_level「${THINKING_LEVEL}」を使えないため、指定せずに試します`);
          noThinkingConfig.add(model);
          stream = await open(model, signal);
        }
        const iterator = stream[Symbol.asyncIterator]();
        return { iterator, first: await iterator.next() };
      };

      const { model, iterator, first } = await firstToAnswer(modelsToTry(), attempt, controller.signal);
      busyUntil.delete(model);

      let finishReason;
      let blocked = false;
      let usage;
      let produced = false; // 文かウィジェットを 1 つでも送ったか
      const widgets = [];
      let askedChoices = false;
      for (let next = first; !next.done; next = await iterator.next()) {
        const chunk = next.value;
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
            const widget = normalizeWidget(part.functionCall.args, { admin, canvasIds });
            if (!widget) {
              log.warn(`AI チャット: 使えないウィジェットが届いたので捨てました: ${req.username}`);
              continue;
            }
            firstOutputMs ??= Date.now() - startedAt;
            start();
            send({ type: "widget", widget });
            void recordWidgetHistory(req.userId, widget, req.body.messages.at(-1).content); // 上部バーの「履歴」に残す（待たない）
            widgets.push(widget.sources ? `${widget.kind}（キャンバスの ${widget.sources.join("・")} 番を読む）` : widget.kind);
            produced = true;
          }
          // どれのことか分からなかったので、候補から選んでもらう（1 回の返事で 1 つだけ）
          if (part.functionCall?.name === "ask_choices" && !askedChoices) {
            const choices = normalizeChoices(part.functionCall.args);
            if (!choices) continue;
            firstOutputMs ??= Date.now() - startedAt;
            start();
            send({ type: "choices", ...choices });
            askedChoices = true;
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
          `${widgets.length ? `、ウィジェット ${widgets.join("・")}` : ""}${askedChoices ? "、候補から選んでもらう" : ""}）`,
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
