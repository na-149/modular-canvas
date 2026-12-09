import { FormEvent, HTMLAttributes, ReactNode, useEffect, useId, useRef, useState } from "react";
import type { TodoEntry, Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { FavoriteButton } from "../Favorites/favorites";
import { AdminLoginsWidget, AdminLogsWidget, AdminUsersWidget } from "../AdminWidgets/AdminWidgets";

/**
 * AI が作ったウィジェットを描く。チャットの中とキャンバスの上の両方で使う。
 * 決まった種類はここで描き、custom（AI が書いた HTML）は外と通信できない枠の中で動かす。
 *
 * メモの文・ToDo の項目・カウンターの値（WidgetState）は呼び出し側が持つ。
 * キャンバスではそれをサーバーに保存する。タイマーの残り時間などは保存しない。
 */
interface WidgetCardProps {
  widget: Widget;
  state: WidgetState;
  onStateChange: (state: WidgetState) => void;
  /** 見出しの右に並べるボタン（キャンバスから取り除く など）。お気に入りの ☆ はいつも付く */
  actions?: ReactNode;
  /** 見出しに付ける属性（キャンバスではドラッグで動かす取っ手にする） */
  headerProps?: HTMLAttributes<HTMLElement>;
  className?: string;
}

export default function WidgetCard({ widget, state, onStateChange, actions, headerProps, className }: WidgetCardProps) {
  const { t } = usePreferences();
  return (
    <section className={`widget${className ? ` ${className}` : ""}`} aria-label={widget.title}>
      <header {...headerProps} className={`widget__head${headerProps?.className ? ` ${headerProps.className}` : ""}`}>
        <span className="widget__title">{widget.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[widget.kind])}</span>
        <FavoriteButton widget={widget} state={state} />
        {actions}
      </header>
      <div className="widget__body">
        <WidgetBody widget={widget} state={state} onStateChange={onStateChange} />
      </div>
    </section>
  );
}

/** ウィジェットの種類の名前（見出しの右に出す） */
export const KIND_LABEL: Record<Widget["kind"], MessageKey> = {
  admin_logs: "widget.kindAdminLogs",
  admin_logins: "widget.kindAdminLogins",
  admin_users: "widget.kindAdminUsers",
  clock: "widget.kindClock",
  timer: "widget.kindTimer",
  memo: "widget.kindMemo",
  todo: "widget.kindTodo",
  counter: "widget.kindCounter",
  custom: "widget.kindCustom",
};

/** 作られたときの中身 */
export function initialWidgetState(widget: Widget): WidgetState {
  switch (widget.kind) {
    case "memo":
      return { text: widget.text };
    case "todo":
      return { items: widget.items.map((text) => ({ text, done: false })) };
    case "counter":
      return { value: widget.start };
    default:
      return null;
  }
}

function WidgetBody({ widget, state, onStateChange }: Pick<WidgetCardProps, "widget" | "state" | "onStateChange">) {
  switch (widget.kind) {
    case "clock":
      return <ClockWidget timeZone={widget.timeZone} />;
    case "timer":
      return <TimerWidget seconds={widget.seconds} />;
    case "memo": {
      const text = state && "text" in state ? state.text : widget.text;
      return <MemoWidget text={text} title={widget.title} onChange={(text) => onStateChange({ text })} />;
    }
    case "todo": {
      const items = state && "items" in state ? state.items : widget.items.map((text) => ({ text, done: false }));
      return <TodoWidget items={items} onChange={(items) => onStateChange({ items })} />;
    }
    case "counter": {
      const value = state && "value" in state ? state.value : widget.start;
      return <CounterWidget value={value} start={widget.start} step={widget.step} onChange={(value) => onStateChange({ value })} />;
    }
    case "custom":
      return <CustomWidget html={widget.html} title={widget.title} />;
    case "admin_logs":
      return <AdminLogsWidget minLevel={widget.minLevel} />;
    case "admin_logins":
      return <AdminLoginsWidget onlyFailures={widget.onlyFailures} />;
    case "admin_users":
      return <AdminUsersWidget />;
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
  // 0 になったら最初の時間に戻して止める。「時間になりました」は次に操作するまで出しておく
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (endsAt === null) return;
    const tick = () => {
      const left = Math.max(0, endsAt - Date.now());
      if (left === 0) {
        setEndsAt(null);
        setRemainingMs(seconds * 1000);
        setFinished(true);
      } else {
        setRemainingMs(left);
      }
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [endsAt, seconds]);

  const running = endsAt !== null;
  const start = () => {
    setFinished(false);
    setEndsAt(Date.now() + remainingMs);
  };
  const pause = () => setEndsAt(null);
  const reset = () => {
    setFinished(false);
    setEndsAt(null);
    setRemainingMs(seconds * 1000);
  };

  return (
    <div className={`widget-timer${finished ? " widget-timer--done" : ""}`}>
      <div className="widget-timer__time" role="timer">
        {formatSeconds(Math.ceil(remainingMs / 1000))}
      </div>
      <p className="widget-timer__done" role="status">
        {finished ? t("widget.timeUp") : ""}
      </p>
      <div className="widget__actions">
        {running ? (
          <button type="button" className="widget__btn" onClick={pause}>
            {t("widget.pause")}
          </button>
        ) : (
          <button type="button" className="widget__btn widget__btn--primary" onClick={start}>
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

function MemoWidget({ text, title, onChange }: { text: string; title: string; onChange: (text: string) => void }) {
  return (
    <textarea
      className="widget-memo"
      value={text}
      maxLength={5000}
      onChange={(e) => onChange(e.target.value)}
      aria-label={title}
      rows={Math.min(10, Math.max(4, text.split("\n").length + 1))}
    />
  );
}

/* ---------- ToDo ---------- */

function TodoWidget({ items, onChange }: { items: TodoEntry[]; onChange: (items: TodoEntry[]) => void }) {
  const { t } = usePreferences();
  const uid = useId();
  const [draft, setDraft] = useState("");

  const add = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || items.length >= 100) return;
    onChange([...items, { text, done: false }]);
    setDraft("");
  };

  return (
    <div className="widget-todo">
      {items.length > 0 && (
        <ul className="widget-todo__list">
          {items.map((item, i) => (
            <li key={i} className={`widget-todo__item${item.done ? " widget-todo__item--done" : ""}`}>
              <input
                type="checkbox"
                id={`${uid}-${i}`}
                checked={item.done}
                onChange={() => onChange(items.map((it, j) => (j === i ? { ...it, done: !it.done } : it)))}
              />
              <label htmlFor={`${uid}-${i}`}>{item.text}</label>
              <button
                type="button"
                className="widget-todo__remove"
                onClick={() => onChange(items.filter((_, j) => j !== i))}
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

function CounterWidget({
  value,
  start,
  step,
  onChange,
}: {
  value: number;
  start: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const { t } = usePreferences();
  // 0.1 + 0.2 のような小数のずれを残さない
  const tidy = (v: number) => Number(v.toFixed(10));
  return (
    <div className="widget-counter">
      <button type="button" className="widget__btn widget-counter__btn" onClick={() => onChange(tidy(value - step))} aria-label={t("widget.decrease")}>
        −
      </button>
      <output className="widget-counter__value" aria-live="polite">
        {value}
      </output>
      <button type="button" className="widget__btn widget-counter__btn" onClick={() => onChange(tidy(value + step))} aria-label={t("widget.increase")}>
        +
      </button>
      <button type="button" className="widget__btn" onClick={() => onChange(start)}>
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
  const scheme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";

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

/** キャンバスで広めに出す種類 */
export const isWideWidget = (widget: Widget) => widget.kind === "admin_logs" || widget.kind === "admin_logins";
