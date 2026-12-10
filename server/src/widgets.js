/**
 * AI チャットで作るウィジェット。
 * AI には create_widget という道具（Gemini の function calling）を渡し、呼ばれたら中身を確かめて画面へ送る。
 *
 * 決まった種類（clock / timer / memo / todo / counter）があればそれを使い、
 * どれにも当てはまらないときだけ custom（AI が書いた HTML）にする。
 * custom は画面側で、外と通信できない隔離された枠（sandbox の iframe）の中で動かす。
 * custom の中で入力した値は widget.save(...) で保存でき（中身は { data }）、次に開いたときに widget.data で読める。
 *
 * 決まった種類にそのまま当てはまる簡単な頼み（「5 分のタイマー」など）以外は、目的に合わせた custom を作らせる
 * （例：ランニングの 1 週間の目標 → ToDo ではなく、日ごとに距離を入れられるカレンダー）。
 * 何を頼まれたのか分からないときは、ask_choices で 2〜3 個の候補から選んでもらう。
 * 画面側の表示は src/components/AiChat/Widgets.tsx。
 *
 * admin_ で始まる種類は「サイト管理ウィジェット」で、管理者（users.role = 'admin'）だけが作れる・置ける。
 *   admin_logs   … サーバーログ（自動で更新）
 *   admin_logins … ログイン履歴（自動で更新）
 *   admin_users  … アカウントの概要（アカウントが増えると更新）
 * 中身は管理者用 API（/api/admin/...）から読むので、権限を外されたあとは表示されない。
 *
 * group は「まとめたウィジェット」。キャンバスでウィジェットを別のウィジェットに重ねて作る（AI は作らない）。
 *   { kind: "group", title, items: [ウィジェット, ...] }   中身の状態は { parts: [それぞれの中身, ...] }
 * group の中に group は入れない（まとめるときに平らにする）。
 */

const USER_KINDS = ["clock", "timer", "memo", "todo", "counter", "custom"];
export const ADMIN_KINDS = ["admin_logs", "admin_logins", "admin_users"];
export const WIDGET_KINDS = [...USER_KINDS, ...ADMIN_KINDS];
const LOG_LEVELS = ["info", "warn", "error"];
const FONT_SIZES = ["small", "medium", "large"];

const MAX_TITLE = 40;
const MAX_MEMO = 2000;
const MAX_TODO_ITEMS = 30;
const MAX_TODO_ITEM = 100;
const MAX_HTML = 30000;
/** まとめたウィジェットに入れられる数 */
export const MAX_GROUP_ITEMS = 6;
export const GROUP_KIND = "group";

/** custom の中で保存できる値の大きさ（JSON にした文字数） */
export const MAX_CUSTOM_DATA = 20000;
/** ask_choices の候補の数・長さ */
const MIN_CHOICES = 2;
const MAX_CHOICES = 3;
const MAX_CHOICE = 60;
const MAX_QUESTION = 200;

/** AI に渡す道具。管理者には管理ウィジェットも作れる形で渡す */
export function widgetTool({ admin = false } = {}) {
  return {
    functionDeclarations: [
      {
        name: "create_widget",
        description:
          "Create a small interactive widget that appears inside this chat and can be placed on the user's canvas. " +
          "Use a built-in kind (clock, timer, memo, todo, counter) only when the request is exactly that simple thing. " +
          "For anything with its own purpose or structure (tracking numbers over days, goals, habits, schedules, budgets, calculators, games and so on), " +
          "use kind 'custom' and write 'html' designed for that purpose." +
          (admin
            ? " The user is a site administrator, so these site-management kinds are also available: " +
              "admin_logs (live server log), admin_logins (live login history), admin_users (account overview)."
            : ""),
        parametersJsonSchema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: admin ? WIDGET_KINDS : USER_KINDS, description: "Which widget to create." },
            title: { type: "string", description: "Short title shown on the widget, in the user's language." },
            timeZone: { type: "string", description: "clock: IANA time zone such as 'Asia/Tokyo'. Omit for the user's local time." },
            minutes: { type: "number", description: "timer: length in minutes (may be fractional, e.g. 0.5 for 30 seconds)." },
            text: { type: "string", description: "memo: initial text." },
            items: { type: "array", items: { type: "string" }, description: "todo: initial items." },
            showSeconds: { type: "boolean", description: "clock: show seconds (default true)." },
            hour12: { type: "boolean", description: "clock: 12-hour time with AM/PM (default false)." },
            showDate: { type: "boolean", description: "clock: show the date (default true)." },
            sound: { type: "boolean", description: "timer: play a sound when time is up (default false)." },
            fontSize: { type: "string", enum: FONT_SIZES, description: "memo: text size (default medium)." },
            hideDone: { type: "boolean", description: "todo: hide completed items (default false)." },
            start: { type: "number", description: "counter: starting value (default 0)." },
            step: { type: "number", description: "counter: amount added or removed per click (default 1)." },
            min: { type: "number", description: "counter: lowest allowed value. Omit for no limit." },
            max: { type: "number", description: "counter: highest allowed value. Omit for no limit." },
            ...(admin
              ? {
                  minLevel: {
                    type: "string",
                    enum: LOG_LEVELS,
                    description: "admin_logs: lowest log level to show (info = everything, warn = warnings and errors, error = errors only).",
                  },
                  onlyFailures: { type: "boolean", description: "admin_logins: show only failed logins." },
                }
              : {}),
            html: {
              type: "string",
              description:
                "custom only: a self-contained HTML fragment with inline <style> and <script>. " +
                "It runs in a sandboxed frame about 310px wide inside (it may be a little wider or narrower, so use flexible widths) with no network access: " +
                "do not load external scripts, fonts, images or data. localStorage and cookies are not available. " +
                "To keep what the user enters: when the script starts, read window.widget.data (the value saved last time, or null on first use) " +
                "and call window.widget.save(value) after every change (any JSON value, under 20 KB). " +
                "Use the CSS system colors Canvas and CanvasText (or light-dark()) so it works in light and dark mode. " +
                "Keep it compact: no big headings (the widget already shows its title), small paddings, readable 13px text.",
            },
          },
          required: ["kind", "title"],
        },
      },
      {
        name: "ask_choices",
        description:
          "Ask the user which of 2 or 3 interpretations they meant, shown as buttons they can click. " +
          "Use it when you cannot tell what the user means; do not create a widget in the same reply.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            question: { type: "string", description: "One short question, in the user's language." },
            options: {
              type: "array",
              items: { type: "string" },
              minItems: MIN_CHOICES,
              maxItems: MAX_CHOICES,
              description: "2 or 3 short, clearly different interpretations, most likely first, in the user's language.",
            },
          },
          required: ["question", "options"],
        },
      },
    ],
  };
}

/** ask_choices の値を確かめる。使えなければ null */
export function normalizeChoices(args) {
  const question = clip(args?.question, MAX_QUESTION);
  const options = [...new Set((Array.isArray(args?.options) ? args.options : []).map((o) => clip(o, MAX_CHOICE)).filter(Boolean))];
  if (!question || options.length < MIN_CHOICES) return null;
  return { question, options: options.slice(0, MAX_CHOICES) };
}

export const ADMIN_WIDGET_PROMPT = `The user is a site administrator. When they ask for a widget that shows server logs, login history or accounts, use the admin_logs, admin_logins or admin_users kind.`;

export const NON_ADMIN_WIDGET_PROMPT = `The user is not a site administrator. If they ask for a widget that shows this site's server logs, login history or account data, explain in one sentence that only administrators can add those widgets. Do not create a custom widget that imitates them with made-up data.`;

export const WIDGET_PROMPT = `When the user asks you to create, make or show a widget, tool, tracker, gadget or small app, call the create_widget function.
First think about what the user is really trying to do, then design the widget that serves that purpose best. Do not squeeze the request into the closest built-in kind.
- Use a built-in kind (clock, timer, memo, todo, counter) only when the request is exactly that simple thing, such as "a 25 minute timer" or "a to-do list for today".
- Otherwise build a custom widget made for the purpose. Example: for "I want to record my running goal for this week", do not make a to-do list; make a 7-day calendar where the user types the distance run each day, with the weekly goal they can set, the total so far and a progress bar. In the same way, a habit tracker is a grid of days to tick, a budget has amount inputs and a running total, a study plan has subjects with hours, a score keeper has a field per player.
- Make custom widgets practical: let the user enter numbers and text where it makes sense, calculate totals, averages or progress for them, and save their input with window.widget.save so it is still there next time.
Before creating anything, check that you understand the request. Ask instead of guessing when:
- it uses a word, slang, nickname or abbreviation whose meaning here you are not sure of (for example "ぴえんなやつ作って"),
- it is vague about what the widget should do ("something for X", "that thing", "a widget for my club"), so two reasonable people would build quite different widgets.
In those cases do not create a widget: call ask_choices with a short question and your 2 or 3 most likely interpretations, each one concrete enough to build (e.g. "作業時間を計るタイマー" rather than "タイマー系"). After the user picks one, build it right away.
If the request is clear, such as "25分のタイマー" or "今週のランニングの目標を記録したい", do not ask; just build it.
Together with a function call, write at most one short sentence. Do not paste the widget's code into your text.`;

const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
const clip = (s, n) => (typeof s === "string" ? s.trim().slice(0, n) : "");

function validTimeZone(tz) {
  if (typeof tz !== "string" || !tz) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

/** true / false のどちらかなら、その値。それ以外（指定なし）は既定値に任せるので入れない */
const optionalBoolean = (v) => (typeof v === "boolean" ? v : undefined);

/**
 * AI が渡してきた値（または画面のウィジェットの設定で変えた値）を確かめて、画面に送る形にする。使えなければ null。
 * 設定画面で足した項目（showSeconds など）は省略できる。省略したときの既定値は画面側（Widgets.tsx）が決める。
 */
export function normalizeWidget(args, { admin = false } = {}) {
  const kind = args?.kind;
  if (!WIDGET_KINDS.includes(kind)) return null;
  if (ADMIN_KINDS.includes(kind) && !admin) return null; // 管理ウィジェットは管理者だけ
  const title = clip(args.title, MAX_TITLE) || kind;

  switch (kind) {
    case "clock":
      return {
        kind,
        title,
        timeZone: validTimeZone(args.timeZone),
        showSeconds: optionalBoolean(args.showSeconds),
        hour12: optionalBoolean(args.hour12),
        showDate: optionalBoolean(args.showDate),
      };
    case "timer": {
      const minutes = isFiniteNumber(args.minutes) && args.minutes > 0 ? Math.min(args.minutes, 24 * 60) : 5;
      return { kind, title, seconds: Math.max(1, Math.round(minutes * 60)), sound: optionalBoolean(args.sound) };
    }
    case "memo":
      return {
        kind,
        title,
        text: typeof args.text === "string" ? args.text.slice(0, MAX_MEMO) : "",
        fontSize: FONT_SIZES.includes(args.fontSize) ? args.fontSize : undefined,
      };
    case "todo": {
      const items = Array.isArray(args.items) ? args.items : [];
      return {
        kind,
        title,
        items: items.map((i) => clip(i, MAX_TODO_ITEM)).filter(Boolean).slice(0, MAX_TODO_ITEMS),
        hideDone: optionalBoolean(args.hideDone),
      };
    }
    case "counter": {
      let min = isFiniteNumber(args.min) ? args.min : undefined;
      let max = isFiniteNumber(args.max) ? args.max : undefined;
      if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
      let start = isFiniteNumber(args.start) ? args.start : 0;
      if (min !== undefined) start = Math.max(min, start);
      if (max !== undefined) start = Math.min(max, start);
      return {
        kind,
        title,
        start,
        step: isFiniteNumber(args.step) && args.step !== 0 ? Math.abs(args.step) : 1,
        min,
        max,
      };
    }
    case "admin_logs":
      return { kind, title, minLevel: LOG_LEVELS.includes(args.minLevel) ? args.minLevel : "info" };
    case "admin_logins":
      return { kind, title, onlyFailures: args.onlyFailures === true };
    case "admin_users":
      return { kind, title };
    case "custom": {
      const html = typeof args.html === "string" ? args.html.trim() : "";
      if (!html || html.length > MAX_HTML) return null;
      return { kind, title, html };
    }
    default:
      return null;
  }
}

/**
 * 画面から届いたウィジェット（normalizeWidget の結果の形）をもう一度確かめる。
 * キャンバスに置くときに使う。画面から届く値は信用せず、AI から届いたときと同じ決まりで直す。
 */
export function normalizeClientWidget(widget, options) {
  if (widget?.kind === GROUP_KIND) return normalizeGroup(widget, options);
  let result;
  if (widget?.kind === "timer") {
    const seconds = Number(widget.seconds);
    result = normalizeWidget({ ...widget, minutes: Number.isFinite(seconds) ? seconds / 60 : undefined }, options);
  } else {
    result = normalizeWidget(widget, options);
  }
  return result && withoutUndefined(result);
}

/** まとめたウィジェットを確かめる。中身は 2〜MAX_GROUP_ITEMS 個で、group は入れられない */
function normalizeGroup(widget, options) {
  if (!Array.isArray(widget.items) || widget.items.length < 2 || widget.items.length > MAX_GROUP_ITEMS) return null;
  const items = [];
  for (const item of widget.items) {
    if (item?.kind === GROUP_KIND) return null;
    const normalized = normalizeClientWidget(item, options);
    if (!normalized) return null;
    items.push(normalized);
  }
  return { kind: GROUP_KIND, title: clip(widget.title, MAX_TITLE) || GROUP_KIND, items };
}

/** 省略した項目（undefined）を取り除く。保存する JSON と、お気に入りの同じ／違うの判定をそろえるため */
const withoutUndefined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

export const isAdminKind = (kind) => ADMIN_KINDS.includes(kind);

/** 管理者だけが使えるウィジェットか（まとめたものは、中に管理ウィジェットが 1 つでもあれば） */
export const needsAdmin = (widget) =>
  isAdminKind(widget?.kind) || (widget?.kind === GROUP_KIND && Array.isArray(widget.items) && widget.items.some((i) => isAdminKind(i?.kind)));

const MAX_STATE_MEMO = 5000;
const MAX_STATE_TODO_ITEMS = 100;

/**
 * 使っているうちに変わる中身（メモの文・ToDo の項目・カウンターの値）を確かめる。
 * 中身を持たない種類は null。おかしな値は undefined（受け付けない）。
 * group のときは widget（まとめたウィジェット）も渡す。中身ごとに確かめ、おかしいものは null（最初の中身）にする。
 */
export function normalizeWidgetState(kind, state, widget) {
  switch (kind) {
    case GROUP_KIND: {
      const items = Array.isArray(widget?.items) ? widget.items : [];
      if (!Array.isArray(state?.parts)) return undefined;
      return { parts: items.map((item, i) => (state.parts[i] == null ? null : normalizeWidgetState(item.kind, state.parts[i]) ?? null)) };
    }
    case "memo":
      return typeof state?.text === "string" ? { text: state.text.slice(0, MAX_STATE_MEMO) } : undefined;
    case "todo": {
      if (!Array.isArray(state?.items)) return undefined;
      const items = state.items
        .filter((i) => typeof i?.text === "string" && i.text.trim())
        .slice(0, MAX_STATE_TODO_ITEMS)
        .map((i) => ({ text: i.text.trim().slice(0, MAX_TODO_ITEM), done: i.done === true }));
      return { items };
    }
    case "counter":
      return isFiniteNumber(state?.value) ? { value: state.value } : undefined;
    case "custom": {
      // AI が書いた HTML が widget.save で保存した値。JSON にできて、大きすぎないものだけ
      if (!state || !("data" in state)) return undefined;
      let json;
      try {
        json = JSON.stringify(state.data ?? null);
      } catch {
        return undefined;
      }
      return json.length <= MAX_CUSTOM_DATA ? { data: JSON.parse(json) } : undefined;
    }
    default:
      return null;
  }
}

/**
 * キャンバスでウィジェットを小さくできる限界（カード全体の幅・高さ、px）。
 * 画面（src/components/Canvas/minSize.ts）と同じ値。AI が作ったものは、画面では中身の高さでさらに大きくすることがある
 */
const SIZE_HEAD_H = 41 + 2; // 見出しの高さと、カードの上下の線
const SIZE_PART_HEAD_H = 30;
const PART_MIN_SIZE = {
  clock: { w: 240, body: 69 },
  timer: { w: 240, body: 129 },
  counter: { w: 260, body: 69 },
  memo: { w: 240, body: 89 },
  todo: { w: 240, body: 159 },
  custom: { w: 310, body: 100 },
  admin_logs: { w: 360, body: 180 },
  admin_logins: { w: 360, body: 180 },
  admin_users: { w: 300, body: 160 },
};
const FALLBACK_MIN_SIZE = { w: 240, body: 69 };
const partMin = (kind) => PART_MIN_SIZE[kind] ?? FALLBACK_MIN_SIZE;

export function minWidgetSize(widget) {
  if (widget?.kind === GROUP_KIND) {
    const items = Array.isArray(widget.items) ? widget.items : [];
    return {
      w: Math.max(260, ...items.map((i) => partMin(i?.kind).w)),
      h: SIZE_HEAD_H + items.reduce((sum, i) => sum + SIZE_PART_HEAD_H + partMin(i?.kind).body, 0),
    };
  }
  const min = partMin(widget?.kind);
  return { w: min.w, h: SIZE_HEAD_H + min.body };
}
