import { FormEvent, useEffect, useId, useRef, useState } from "react";
import type { Widget } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";

/**
 * AI チャットで届いたウィジェットを、チャットの中でそのまま動かす。
 * 決まった種類はここで描き、custom（AI が書いた HTML）は外と通信できない枠の中で動かす。
 * 中の状態（タイマーの残りやメモの文）はこのタブを開いているあいだだけ残る。
 */
export default function WidgetCard({ widget }: { widget: Widget }) {
  const { t } = usePreferences();
  return (
    <section className="widget" aria-label={widget.title}>
      <header className="widget__head">
        <span className="widget__title">{widget.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[widget.kind])}</span>
      </header>
      <div className="widget__body">
        <WidgetBody widget={widget} />
      </div>
    </section>
  );
}

const KIND_LABEL: Record<Widget["kind"], MessageKey> = {
  clock: "widget.kindClock",
  timer: "widget.kindTimer",
  memo: "widget.kindMemo",
  todo: "widget.kindTodo",
  counter: "widget.kindCounter",
  custom: "widget.kindCustom",
};

function WidgetBody({ widget }: { widget: Widget }) {
  switch (widget.kind) {
    case "clock":
      return <ClockWidget timeZone={widget.timeZone} />;
    case "timer":
      return <TimerWidget seconds={widget.seconds} />;
    case "memo":
      return <MemoWidget text={widget.text} title={widget.title} />;
    case "todo":
      return <TodoWidget items={widget.items} />;
    case "counter":
      return <CounterWidget start={widget.start} step={widget.step} />;
    case "custom":
      return <CustomWidget html={widget.html} title={widget.title} />;
  }
}

/** 会話を AI に送り直すときの、ウィジェットの短い説明（中身の HTML は送らない） */
export function describeWidget(widget: Widget): string {
  const detail =
    widget.kind === "timer"
      ? `, ${widget.seconds} seconds`
      : widget.kind === "todo"
        ? `, items: ${widget.items.join(" / ")}`
        : widget.kind === "counter"
          ? `, start ${widget.start}, step ${widget.step}`
          : widget.kind === "clock" && widget.timeZone
            ? `, time zone ${widget.timeZone}`
            : "";
  return `[Created a ${widget.kind} widget "${widget.title}"${detail}]`;
}

/* ---------- 時計 ---------- */

function ClockWidget({ timeZone }: { timeZone?: string }) {
  const { language } = usePreferences();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const locale = language === "ja" ? "ja-JP" : "en-US";
  return (
    <div className="widget-clock">
      <div className="widget-clock__time">
        {now.toLocaleTimeString(locale, { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit" })}
      </div>
      <div className="widget-clock__date">
        {now.toLocaleDateString(locale, { timeZone, year: "numeric", month: "long", day: "numeric", weekday: "short" })}
        {timeZone && ` · ${timeZone}`}
      </div>
    </div>
  );
}

/* ---------- タイマー ---------- */

const formatSeconds = (total: number) => {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

function TimerWidget({ seconds }: { seconds: number }) {
  const { t } = usePreferences();
  const [remainingMs, setRemainingMs] = useState(seconds * 1000);
  const [endsAt, setEndsAt] = useState<number | null>(null); // 動いているときだけ終わる時刻

  useEffect(() => {
    if (endsAt === null) return;
    const tick = () => {
      const left = Math.max(0, endsAt - Date.now());
      setRemainingMs(left);
      if (left === 0) setEndsAt(null);
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [endsAt]);

  const running = endsAt !== null;
  const finished = remainingMs === 0;
  const start = () => setEndsAt(Date.now() + remainingMs);
  const pause = () => setEndsAt(null);
  const reset = () => {
    setEndsAt(null);
    setRemainingMs(seconds * 1000);
  };

  return (
    <div className={`widget-timer${finished ? " widget-timer--done" : ""}`}>
      <div className="widget-timer__time" role="timer" aria-live={finished ? "assertive" : "off"}>
        {finished ? t("widget.timeUp") : formatSeconds(Math.ceil(remainingMs / 1000))}
      </div>
      <div className="widget__actions">
        {running ? (
          <button type="button" className="widget__btn" onClick={pause}>
            {t("widget.pause")}
          </button>
        ) : (
          <button type="button" className="widget__btn widget__btn--primary" onClick={start} disabled={finished}>
            {t("widget.start")}
          </button>
        )}
        <button type="button" className="widget__btn" onClick={reset}>
          {t("widget.reset")}
        </button>
      </div>
    </div>
  );
}

/* ---------- メモ ---------- */

function MemoWidget({ text, title }: { text: string; title: string }) {
  const [value, setValue] = useState(text);
  return (
    <textarea
      className="widget-memo"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      aria-label={title}
      rows={Math.min(10, Math.max(4, value.split("\n").length + 1))}
    />
  );
}

/* ---------- ToDo ---------- */

interface TodoItem {
  id: number;
  text: string;
  done: boolean;
}

function TodoWidget({ items }: { items: string[] }) {
  const { t } = usePreferences();
  const uid = useId();
  const nextId = useRef(items.length);
  const [list, setList] = useState<TodoItem[]>(() => items.map((text, id) => ({ id, text, done: false })));
  const [draft, setDraft] = useState("");

  const add = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setList((prev) => [...prev, { id: nextId.current++, text, done: false }]);
    setDraft("");
  };

  return (
    <div className="widget-todo">
      {list.length > 0 && (
        <ul className="widget-todo__list">
          {list.map((item) => (
            <li key={item.id} className={`widget-todo__item${item.done ? " widget-todo__item--done" : ""}`}>
              <input
                type="checkbox"
                id={`${uid}-${item.id}`}
                checked={item.done}
                onChange={() => setList((prev) => prev.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)))}
              />
              <label htmlFor={`${uid}-${item.id}`}>{item.text}</label>
              <button
                type="button"
                className="widget-todo__remove"
                onClick={() => setList((prev) => prev.filter((i) => i.id !== item.id))}
                aria-label={t("widget.remove", { item: item.text })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="widget-todo__add" onSubmit={add}>
        <input
          className="widget__input"
          value={draft}
          maxLength={100}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t("widget.addPlaceholder")}
          aria-label={t("widget.addPlaceholder")}
        />
        <button type="submit" className="widget__btn" disabled={!draft.trim()}>
          {t("widget.add")}
        </button>
      </form>
    </div>
  );
}

/* ---------- カウンター ---------- */

function CounterWidget({ start, step }: { start: number; step: number }) {
  const { t } = usePreferences();
  const [value, setValue] = useState(start);
  // 0.1 + 0.2 のような小数のずれを表示に出さない
  const shown = Number(value.toFixed(10));
  return (
    <div className="widget-counter">
      <button type="button" className="widget__btn widget-counter__btn" onClick={() => setValue((v) => v - step)} aria-label={t("widget.decrease")}>
        −
      </button>
      <output className="widget-counter__value" aria-live="polite">
        {shown}
      </output>
      <button type="button" className="widget__btn widget-counter__btn" onClick={() => setValue((v) => v + step)} aria-label={t("widget.increase")}>
        +
      </button>
      <button type="button" className="widget__btn" onClick={() => setValue(start)}>
        {t("widget.reset")}
      </button>
    </div>
  );
}

/* ---------- AI が自由に作ったもの ---------- */

const MIN_FRAME_HEIGHT = 60;
const MAX_FRAME_HEIGHT = 480;

/**
 * AI が書いた HTML を、外と通信できない枠で動かす。
 *   sandbox="allow-scripts" … スクリプトは動くが、このアプリのページ・ログイン情報には触れない（別の出どころ扱い）
 *   CSP … 外部のファイルやサーバーへの通信を止める
 * 中身の高さだけ postMessage で受け取り、枠の高さを合わせる。
 */
function CustomWidget({ html, title }: { html: string; title: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);
  const scheme = document.documentElement.getAttribute("data-theme") ?? "light dark";

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow) return;
      const h = (e.data as { widgetHeight?: unknown })?.widgetHeight;
      if (typeof h === "number" && Number.isFinite(h)) {
        setHeight(Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.ceil(h))));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const srcDoc = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>:root{color-scheme:${scheme}}html,body{margin:0}body{padding:12px;font:13px/1.5 system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;background:transparent}</style>
</head><body>${html}
<script>(function(){var post=function(){parent.postMessage({widgetHeight:document.documentElement.scrollHeight},"*")};new ResizeObserver(post).observe(document.documentElement);post();})();</script>
</body></html>`;

  return (
    <iframe
      ref={frameRef}
      className="widget-custom"
      title={title}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{ height }}
    />
  );
}
