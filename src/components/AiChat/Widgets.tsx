import { FormEvent, HTMLAttributes, MouseEvent, ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { GroupWidget as GroupWidgetData, PartState, PartWidget, TodoEntry, Widget, WidgetShape, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { FavoriteButton, useFavorites } from "../Favorites/favorites";
import WidgetMenu, { WidgetMenuItem } from "./WidgetMenu";
import { AdminLoginsWidget, AdminLogsWidget, AdminUsersWidget } from "../AdminWidgets/AdminWidgets";
import WidgetSettings from "./WidgetSettings";
import { useCanvasItem } from "../Canvas/canvasItem";
import { CUSTOM_MIN_ZOOM } from "../Canvas/minSize";
import { useCanvasSources } from "../Canvas/canvasSources";

/**
 * AI が作ったウィジェットを描く。チャットの中とキャンバスの上の両方で使う。
 * 決まった種類はここで描き、custom（AI が書いた HTML）は外と通信できない枠の中で動かす。
 *
 * メモの文・ToDo の項目・カウンターの値（WidgetState）は呼び出し側が持つ。
 * キャンバスではそれをサーバーに保存する。タイマーの残り時間などは保存しない。
 *
 * 見出しの ⚙ でウィジェットごとの設定（タイトル・タイマーの時間・時計のタイムゾーンなど）を変えられる。
 * 変えた設定は onWidgetChange で呼び出し側に渡す（キャンバスではサーバーに保存する）。
 *
 * group（まとめたウィジェット）は、中のウィジェットを上から順に並べる。中身も設定も 1 つずつ別に持つ。
 *
 * widget.shape で形を変える（AiChat.css の widget--shape-*）。どの形でも、名前を上の真ん中、⚙・☆・× など（widget__tools）を
 * 下の真ん中のバーに置き、中身をそのあいだに置く。丸と楕円（widget--round）は中身を円の中の横長の四角に置く（⚙ で設定しているあいだは四角で出す）。
 *
 * 右クリック（キーボードのメニューキー・Shift + F10）で、設定・お気に入り・menuItems（キャンバスの分ける・削除）のメニューを出す。
 * 入力欄や文の中では、コピーや貼り付けができるようにブラウザのメニューのままにする。
 */
interface WidgetCardProps {
  widget: Widget;
  state: WidgetState;
  onStateChange: (state: WidgetState) => void;
  /** 設定を変えたとき。渡さなければ ⚙ を出さない */
  onWidgetChange?: (widget: Widget) => void;
  /**
   * 中身から直接変えられる設定を変えたとき（いまはタイマーの時間。時間の表示を押して変える）。
   * キャンバスでは使うモードでも渡す。渡さなければ中身からは変えられない
   */
  onContentChange?: (widget: Widget) => void;
  /** 見本として見せるだけで、中身は操作できない（AI チャットの中）。見出しの ⚙ と ☆ は使える */
  preview?: boolean;
  /** 見出しの右に並べるボタン（キャンバスから取り除く など）。お気に入りの ☆ はいつも付く */
  actions?: ReactNode;
  /** 右クリックのメニューの、設定とお気に入りのあとに並べる項目（キャンバスの分ける・削除 など） */
  menuItems?: WidgetMenuItem[];
  /** 見出しに付ける属性（キャンバスではドラッグで動かす取っ手にする） */
  headerProps?: HTMLAttributes<HTMLElement>;
  className?: string;
}

export default function WidgetCard({
  widget,
  state,
  onStateChange,
  onWidgetChange,
  onContentChange,
  preview,
  actions,
  menuItems,
  headerProps,
  className,
}: WidgetCardProps) {
  const { t } = usePreferences();
  const { find, toggle } = useFavorites();
  const [editing, setEditing] = useState(false);
  /** 右クリックのメニュー（出す場所） */
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const settingsId = useId();

  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    // 入力欄・選んだ文の上では、ブラウザのメニュー（コピー・貼り付け）を使えるようにする
    if (target.closest("input, textarea, select, [contenteditable]") || !window.getSelection()?.isCollapsed) return;
    e.preventDefault();
    e.stopPropagation();
    // キーボードから開いたとき（座標が 0）は、名前の左下に出す
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    const r = (e.currentTarget.querySelector(".widget__title") ?? e.currentTarget).getBoundingClientRect();
    setMenu(fromKeyboard ? { x: r.left, y: r.bottom + 4 } : { x: e.clientX, y: e.clientY });
  };
  const favorite = find(widget) !== undefined;
  const items: WidgetMenuItem[] = [
    ...(onWidgetChange ? [{ key: "settings", label: t("widget.settings"), onSelect: () => setEditing(true) }] : []),
    {
      key: "favorite",
      label: t(favorite ? "widget.menuFavoriteRemove" : "favorites.register"),
      onSelect: () => void toggle(widget, state),
    },
    ...(menuItems ?? []),
  ];

  // 丸・楕円は中が狭いので、設定しているあいだだけ四角で出す
  // （キャンバスの編集モードを終えて ⚙ が消えたときは、設定を閉じたものとして扱う）
  const shape = editing && onWidgetChange && isRoundShape(widget.shape) ? "rect" : (widget.shape ?? "rect");
  const round = isRoundShape(shape);
  return (
    <section
      className={`widget widget--shape-${shape}${round ? " widget--round" : ""}${preview ? " widget--preview" : ""}${className ? ` ${className}` : ""}`}
      aria-label={widget.title}
      onContextMenu={onContextMenu}
    >
      <header {...headerProps} className={`widget__head${headerProps?.className ? ` ${headerProps.className}` : ""}`}>
        <span className="widget__title">{widget.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[widget.kind])}</span>
        <span className="widget__tools">
          {onWidgetChange && (
            <button
              type="button"
              className={`widget__icon-btn${editing ? " widget__icon-btn--active" : ""}`}
              onClick={() => setEditing((v) => !v)}
              aria-expanded={editing}
              aria-controls={settingsId}
              aria-label={t("widget.settingsLabel", { title: widget.title })}
              title={t("widget.settings")}
            >
              <GearIcon />
            </button>
          )}
          <FavoriteButton widget={widget} state={state} />
          {actions}
        </span>
      </header>
      <div className="widget__body">
        {editing && onWidgetChange ? (
          <WidgetSettings
            id={settingsId}
            widget={widget}
            onSave={(next) => {
              onWidgetChange(next);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : preview ? (
          // 見本：クリックもキーボードも届かないようにする（inert）
          <div className="widget__preview" inert>
            <WidgetBody widget={widget} state={state} onStateChange={onStateChange} />
          </div>
        ) : (
          <WidgetBody
            widget={widget}
            state={state}
            onStateChange={onStateChange}
            onWidgetChange={onWidgetChange}
            onContentChange={onContentChange}
          />
        )}
      </div>
      {menu && <WidgetMenu x={menu.x} y={menu.y} label={t("widget.menu", { title: widget.title })} items={items} onClose={closeMenu} />}
    </section>
  );
}

/** 丸・楕円（名前と道具をふちに置き、中身を内側の四角に入れる形） */
export const isRoundShape = (shape: WidgetShape | undefined) => shape === "circle" || shape === "ellipse";

function GearIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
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
  group: "widget.kindGroup",
};

/** 作られたときの中身 */
export function initialWidgetState(widget: Widget): WidgetState {
  return widget.kind === "group" ? { parts: widget.items.map(initialPartState) } : initialPartState(widget);
}

function initialPartState(widget: PartWidget): PartState {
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

function WidgetBody({
  widget,
  state,
  onStateChange,
  onWidgetChange,
  onContentChange,
}: Pick<WidgetCardProps, "widget" | "state" | "onStateChange" | "onWidgetChange" | "onContentChange">) {
  switch (widget.kind) {
    case "group":
      return (
        <GroupWidget
          widget={widget}
          state={state}
          onStateChange={onStateChange}
          onWidgetChange={onWidgetChange}
          onContentChange={onContentChange}
        />
      );
    case "clock":
      return (
        <ClockWidget
          timeZone={widget.timeZone}
          showSeconds={widget.showSeconds ?? true}
          hour12={widget.hour12 ?? false}
          showDate={widget.showDate ?? true}
        />
      );
    case "timer":
      // 時間を変えたら最初からにする
      return (
        <TimerWidget
          key={widget.seconds}
          seconds={widget.seconds}
          sound={widget.sound ?? false}
          onSecondsChange={onContentChange && ((seconds) => onContentChange({ ...widget, seconds }))}
        />
      );
    case "memo": {
      const text = state && "text" in state ? state.text : widget.text;
      return (
        <MemoWidget text={text} title={widget.title} fontSize={widget.fontSize ?? "medium"} onChange={(text) => onStateChange({ text })} />
      );
    }
    case "todo": {
      const items = state && "items" in state ? state.items : widget.items.map((text) => ({ text, done: false }));
      return <TodoWidget items={items} hideDone={widget.hideDone ?? false} onChange={(items) => onStateChange({ items })} />;
    }
    case "counter": {
      const value = state && "value" in state ? state.value : widget.start;
      return (
        <CounterWidget
          value={value}
          start={widget.start}
          step={widget.step}
          min={widget.min}
          max={widget.max}
          onChange={(value) => onStateChange({ value })}
        />
      );
    }
    case "custom":
      return (
        <CustomWidget
          html={widget.html}
          title={widget.title}
          data={state && "data" in state ? state.data : null}
          onSave={(data) => onStateChange({ data })}
          sources={widget.sources}
        />
      );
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
            : widget.kind === "custom" && widget.sources
              ? `, reads canvas widgets ${widget.sources.join(", ")}`
              : "";
  return `[Created a ${widget.kind} widget "${widget.title}"${detail}]`;
}

/* ---------- まとめたウィジェット ---------- */

function GroupWidget({
  widget,
  state,
  onStateChange,
  onWidgetChange,
  onContentChange,
}: {
  widget: GroupWidgetData;
  state: WidgetState;
  onStateChange: (state: WidgetState) => void;
  onWidgetChange?: (widget: Widget) => void;
  onContentChange?: (widget: Widget) => void;
}) {
  /** i 番目の中身を next にしたまとめ */
  const withPart = (i: number, next: Widget): Widget => ({
    ...widget,
    items: widget.items.map((it, j) => (j === i ? (next as PartWidget) : it)),
  });
  const parts = state && "parts" in state ? state.parts : [];
  const partState = (i: number) => parts[i] ?? initialPartState(widget.items[i]);
  return (
    <div className="widget-group">
      {widget.items.map((item, i) => (
        <GroupPart
          // 種類が同じ並びのあいだは、タイマーの残り時間などを持ち越す
          key={`${i}-${item.kind}`}
          item={item}
          state={partState(i)}
          onStateChange={(next) =>
            onStateChange({ parts: widget.items.map((it, j) => (j === i ? (next as PartState) : partState(j))) })
          }
          onWidgetChange={onWidgetChange && ((next) => onWidgetChange(withPart(i, next)))}
          onContentChange={onContentChange && ((next) => onContentChange(withPart(i, next)))}
        />
      ))}
    </div>
  );
}

function GroupPart({
  item,
  state,
  onStateChange,
  onWidgetChange,
  onContentChange,
}: {
  item: PartWidget;
  state: PartState;
  onStateChange: (state: WidgetState) => void;
  onWidgetChange?: (widget: Widget) => void;
  onContentChange?: (widget: Widget) => void;
}) {
  const { t } = usePreferences();
  const [editing, setEditing] = useState(false);
  const settingsId = useId();
  return (
    <section className={`widget-group__part widget-group__part--${item.kind}`} aria-label={item.title}>
      <div className="widget-group__head">
        <span className="widget-group__title">{item.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[item.kind])}</span>
        {onWidgetChange && (
          <button
            type="button"
            className={`widget__icon-btn${editing ? " widget__icon-btn--active" : ""}`}
            onClick={() => setEditing((v) => !v)}
            aria-expanded={editing}
            aria-controls={settingsId}
            aria-label={t("widget.settingsLabel", { title: item.title })}
            title={t("widget.settings")}
          >
            <GearIcon />
          </button>
        )}
      </div>
      {editing && onWidgetChange ? (
        <WidgetSettings
          id={settingsId}
          widget={item}
          onSave={(next) => {
            onWidgetChange(next);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <WidgetBody widget={item} state={state} onStateChange={onStateChange} onContentChange={onContentChange} />
      )}
    </section>
  );
}

/* ---------- 時計 ---------- */

function ClockWidget({
  timeZone,
  showSeconds,
  hour12,
  showDate,
}: {
  timeZone?: string;
  showSeconds: boolean;
  hour12: boolean;
  showDate: boolean;
}) {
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
        {now.toLocaleTimeString(locale, {
          timeZone,
          hour12,
          hour: hour12 ? "numeric" : "2-digit",
          minute: "2-digit",
          second: showSeconds ? "2-digit" : undefined,
        })}
      </div>
      {(showDate || timeZone) && (
        <div className="widget-clock__date">
          {showDate && now.toLocaleDateString(locale, { timeZone, year: "numeric", month: "long", day: "numeric", weekday: "short" })}
          {showDate && timeZone && " · "}
          {timeZone}
        </div>
      )}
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

/** 時間になったことを知らせる短い音（3 回） */
function playChime() {
  try {
    const ctx = new AudioContext();
    [0, 0.35, 0.7].forEach((offset) => {
      const at = ctx.currentTime + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.2, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.3);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {
    /* 音が出せない環境では鳴らさない */
  }
}

/** タイマーの長さの上限（WidgetSettings・サーバーと同じ 24 時間） */
const MAX_TIMER_SECONDS = 24 * 60 * 60;

/**
 * タイマー。止まっているときは時間の表示を押すと、その場で時・分・秒を入れて長さを変えられる
 * （onSecondsChange を渡したときだけ。変えた長さは保存され、残り時間は最初からになる）。
 */
function TimerWidget({
  seconds,
  sound,
  onSecondsChange,
}: {
  seconds: number;
  sound: boolean;
  onSecondsChange?: (seconds: number) => void;
}) {
  const { t } = usePreferences();
  /** 長さを入れているあいだの欄の中身（時・分・秒）。null なら入れていない */
  const [fields, setFields] = useState<[string, string, string] | null>(null);
  const [invalid, setInvalid] = useState(false);
  const fieldsId = useId();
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
        if (sound) playChime();
      } else {
        setRemainingMs(left);
      }
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [endsAt, seconds, sound]);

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

  const openSetting = () => {
    setFinished(false);
    setInvalid(false);
    setFields([String(Math.floor(seconds / 3600)), String(Math.floor((seconds % 3600) / 60)), String(seconds % 60)]);
  };
  const closeSetting = () => {
    setFields(null);
    setInvalid(false);
  };
  const saveSetting = (e: FormEvent) => {
    e.preventDefault();
    if (!fields || !onSecondsChange) return;
    const [h, m, sec] = fields.map((v) => (v.trim() === "" ? 0 : Number(v)));
    const total = h * 3600 + m * 60 + sec;
    if (![h, m, sec].every((n) => Number.isInteger(n) && n >= 0) || total < 1 || total > MAX_TIMER_SECONDS) {
      setInvalid(true);
      return;
    }
    closeSetting();
    // 長さが変わると key が変わって最初からになる。同じなら残り時間を戻すだけ
    if (total === seconds) reset();
    else onSecondsChange(total);
  };

  if (fields && onSecondsChange) {
    const units = [t("widget.unitHours"), t("widget.unitMinutes"), t("widget.unitSeconds")];
    const maxes = [24, 59, 59];
    return (
      <form
        className="widget-timer widget-timer--setting"
        onSubmit={saveSetting}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            closeSetting();
          }
        }}
        aria-label={t("widget.timerSetTitle")}
      >
        <div className="widget-timer__fields" role="group" aria-labelledby={fieldsId}>
          <span id={fieldsId} className="widget-timer__fields-label">
            {t("widget.settingDuration")}
          </span>
          {fields.map((value, i) => (
            <label key={i} className="widget-timer__field">
              <input
                className="widget__input"
                type="number"
                inputMode="numeric"
                min={0}
                max={maxes[i]}
                step={1}
                value={value}
                // 分の欄から入れ始められるようにする
                autoFocus={i === 1}
                onFocus={(e) => e.currentTarget.select()}
                aria-invalid={invalid || undefined}
                onChange={(e) => {
                  setInvalid(false);
                  setFields((f) => f && (f.map((v, j) => (j === i ? e.target.value : v)) as [string, string, string]));
                }}
              />
              {units[i]}
            </label>
          ))}
        </div>
        <p className="widget-timer__done" role="status">
          {invalid ? t("widget.timerInvalid") : ""}
        </p>
        <div className="widget__actions">
          <button type="submit" className="widget__btn widget__btn--primary">
            {t("widget.timerSetSave")}
          </button>
          <button type="button" className="widget__btn" onClick={closeSetting}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
    );
  }

  const time = formatSeconds(Math.ceil(remainingMs / 1000));
  return (
    <div className={`widget-timer${finished ? " widget-timer--done" : ""}`}>
      <div className="widget-timer__time" role="timer">
        {onSecondsChange && !running ? (
          // 止まっているときだけ、押すと長さを変えられる
          <button
            type="button"
            className="widget-timer__time-btn"
            onClick={openSetting}
            title={t("widget.timerSetHint")}
            aria-label={t("widget.timerSetLabel", { time })}
          >
            {time}
            {/* 押すと変えられることが一目で分かるように、えんぴつを添える */}
            <svg
              className="widget-timer__time-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        ) : (
          time
        )}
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

function MemoWidget({
  text,
  title,
  fontSize,
  onChange,
}: {
  text: string;
  title: string;
  fontSize: "small" | "medium" | "large";
  onChange: (text: string) => void;
}) {
  return (
    <textarea
      className={`widget-memo widget-memo--${fontSize}`}
      value={text}
      maxLength={5000}
      onChange={(e) => onChange(e.target.value)}
      aria-label={title}
      rows={Math.min(10, Math.max(4, text.split("\n").length + 1))}
    />
  );
}

/* ---------- ToDo ---------- */

function TodoWidget({
  items,
  hideDone,
  onChange,
}: {
  items: TodoEntry[];
  hideDone: boolean;
  onChange: (items: TodoEntry[]) => void;
}) {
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

  // 隠すときも、消すときの番号がずれないように元の番号を持っておく
  const shown = items.map((item, i) => ({ item, i })).filter(({ item }) => !(hideDone && item.done));
  const hiddenCount = items.length - shown.length;

  return (
    <div className="widget-todo">
      {shown.length > 0 && (
        <ul className="widget-todo__list">
          {shown.map(({ item, i }) => (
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
      {hiddenCount > 0 && <p className="widget-todo__hidden">{t("widget.hiddenDone", { count: hiddenCount })}</p>}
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
  min,
  max,
  onChange,
}: {
  value: number;
  start: number;
  step: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  const { t } = usePreferences();
  // 0.1 + 0.2 のような小数のずれを残さず、最小値・最大値の中に収める
  const fit = (v: number) => {
    let n = Number(v.toFixed(10));
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    return n;
  };
  const current = fit(value); // 設定で範囲を狭めたときも、範囲の中で表示する
  return (
    <div className="widget-counter">
      <button
        type="button"
        className="widget__btn widget-counter__btn"
        onClick={() => onChange(fit(current - step))}
        disabled={min !== undefined && current <= min}
        aria-label={t("widget.decrease")}
      >
        −
      </button>
      <output className="widget-counter__value" aria-live="polite">
        {current}
      </output>
      <button
        type="button"
        className="widget__btn widget-counter__btn"
        onClick={() => onChange(fit(current + step))}
        disabled={max !== undefined && current >= max}
        aria-label={t("widget.increase")}
      >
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
 * 中身の高さを postMessage で受け取り、枠の高さを合わせる。
 *
 * 入力した値を残せるように、枠の中に window.widget を用意する。
 *   widget.data        … 前回保存した値（初めては null）
 *   widget.save(value) … 値を保存する（JSON にできる値、20 KB まで）。親（この画面）に postMessage で届き、
 *                        キャンバスではサーバーに保存される（中身は { data }）
 *   widget.sources     … sources に書いたキャンバスのウィジェットの今の中身 { 番号: { title, kind, value } }。
 *                        キャンバスで変わるたびに届き直し、widget.onSources(sources) を呼ぶ
 */
function CustomWidget({
  html,
  title,
  data,
  onSave,
  sources,
}: {
  html: string;
  title: string;
  data: unknown;
  onSave: (data: unknown) => void;
  sources?: string[];
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // キャンバスでは、ウィジェットの幅に合わせて中身を拡大・縮小する（既定の幅で等倍）。
  // 高さを決めたときは、その高さにも収まるようにする
  const canvasItem = useCanvasItem();
  const loaded = useRef(false);
  const canvasItemRef = useRef(canvasItem);
  useEffect(() => {
    canvasItemRef.current = canvasItem;
  }, [canvasItem]);
  const postFit = () => {
    if (canvasItem && loaded.current) {
      frameRef.current?.contentWindow?.postMessage({ widgetFit: CUSTOM_FIT_WIDTH, fitHeight: canvasItem.fitHeight }, "*");
    }
  };
  useEffect(postFit, [canvasItem?.fitHeight]); // eslint-disable-line react-hooks/exhaustive-deps
  const [height, setHeight] = useState(160);
  const scheme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  // 枠に渡すのは、表示したときの値だけ（保存のたびに枠を作り直さない）
  const [initialData] = useState(data);

  // 読むウィジェットの今の中身（JSON の文字列。変わったときだけ枠に送り直す）
  const canvasWidgets = useCanvasSources();
  const sourcesJson = useMemo(() => {
    const result: Record<string, { title: string; kind: string; value: unknown }> = {};
    for (const id of sources ?? []) {
      const found = canvasWidgets.find((w) => w.id === id);
      if (found) result[id] = { title: found.widget.title, kind: found.widget.kind, value: widgetValue(found.widget, found.state) };
    }
    return JSON.stringify(result);
  }, [sources, canvasWidgets]);
  const sourcesRef = useRef(sourcesJson);
  const [initialSources] = useState(sourcesJson);
  const postSources = () => frameRef.current?.contentWindow?.postMessage({ widgetSources: sourcesRef.current }, "*");
  useEffect(() => {
    if (sourcesRef.current === sourcesJson) return;
    sourcesRef.current = sourcesJson;
    postSources();
  }, [sourcesJson]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow) return;
      const message = e.data as { widgetHeight?: unknown; widgetNatural?: unknown; widgetSave?: unknown };
      const natural = message?.widgetNatural;
      if (typeof natural === "number" && Number.isFinite(natural) && natural > 0) canvasItemRef.current?.onCustomHeight(Math.min(natural, 4000));
      const h = message?.widgetHeight;
      if (typeof h === "number" && Number.isFinite(h)) {
        setHeight(Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.ceil(h))));
      }
      if (typeof message?.widgetSave === "string" && message.widgetSave.length <= MAX_CUSTOM_DATA) {
        try {
          onSaveRef.current(JSON.parse(message.widgetSave));
        } catch {
          /* JSON でなければ保存しない */
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const srcDoc = useMemo(
    () => buildCustomDocument(html, scheme, initialData, initialSources),
    [html, scheme, initialData, initialSources],
  );

  return (
    <iframe
      ref={frameRef}
      className="widget-custom"
      title={title}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{ height }}
      onLoad={() => {
        loaded.current = true;
        postFit();
        // 枠を作ってから読み込み終わるまでに変わった中身も届ける
        if (sourcesRef.current !== initialSources) postSources();
      }}
    />
  );
}

/** キャンバスで中身を等倍で出す枠の幅（px。.canvas__item--custom の幅 360px から左右の線を引いたもの） */
const CUSTOM_FIT_WIDTH = 358;

/** 保存できる値の大きさ（server/src/widgets.js の MAX_CUSTOM_DATA と合わせる） */
const MAX_CUSTOM_DATA = 20000;

function buildCustomDocument(html: string, scheme: string, data: unknown, sourcesJson: string): string {
  // </script> などで枠の中の script を抜け出せないよう、< を書き換えておく
  const json = JSON.stringify(data ?? null).replace(/</g, "\\u003c");
  const sources = sourcesJson.replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>:root{color-scheme:${scheme}}html,body{margin:0}body{padding:12px;font:13px/1.5 system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;background:transparent}</style>
<script>window.widget={data:${json},save:function(v){var s;try{s=JSON.stringify(v===undefined?null:v)}catch(e){return false}if(s.length>${MAX_CUSTOM_DATA})return false;window.widget.data=JSON.parse(s);parent.postMessage({widgetSave:s},"*");return true},sources:${sources},onSources:null};
window.addEventListener("message",function(e){if(e.source!==parent||!e.data||typeof e.data.widgetSources!=="string")return;var v;try{v=JSON.parse(e.data.widgetSources)}catch(x){return}window.widget.sources=v;if(typeof window.widget.onSources==="function")window.widget.onSources(v)});</script>
</head><body>${html}
<script>(function(){var de=document.documentElement,base=0,post=function(){var h=de.getBoundingClientRect().height;parent.postMessage({widgetHeight:Math.ceil(h),widgetNatural:Math.ceil(h/(parseFloat(de.style.zoom)||1))},"*")},fitH=false,fit=function(){if(!base){de.style.zoom="";return}var z=innerWidth/base;if(fitH){de.style.zoom="1";var h=de.getBoundingClientRect().height;if(h>0)z=Math.min(z,innerHeight/h)}de.style.zoom=String(Math.min(3,Math.max(${CUSTOM_MIN_ZOOM},z)))};addEventListener("resize",fit);addEventListener("message",function(e){if(e.source===parent&&e.data&&typeof e.data.widgetFit==="number"){base=e.data.widgetFit;fitH=e.data.fitHeight===true;fit()}});new ResizeObserver(post).observe(de);post();})();</script>
</body></html>`;
}

/**
 * ウィジェットの今の中身を、AI が作ったウィジェットに渡す形にする（server/src/widgets.js の widgetValue と同じ）。
 *   memo → { text } / todo → { items } / counter → { value } / timer → { seconds }
 *   custom → widget.save で保存した値 / group → { parts: [{ kind, title, value }] } / それ以外 → null
 */
export function widgetValue(widget: Widget, state: WidgetState): unknown {
  if (widget.kind === "group") {
    const parts = state && "parts" in state ? state.parts : [];
    return { parts: widget.items.map((item, i) => ({ kind: item.kind, title: item.title, value: widgetValue(item, parts[i] ?? null) })) };
  }
  const s = (state ?? initialPartState(widget)) as PartState;
  switch (widget.kind) {
    case "memo":
      return { text: s && "text" in s ? s.text : widget.text };
    case "todo":
      return { items: s && "items" in s ? s.items : [] };
    case "counter":
      return { value: s && "value" in s ? s.value : widget.start };
    case "timer":
      return { seconds: widget.seconds };
    case "custom":
      return s && "data" in s ? s.data : null;
    default:
      return null;
  }
}

/**
 * キャンバスでの幅の種類と、その幅（px。Canvas.css の .canvas__item--〇〇 と合わせる）。
 *   wide   … ログやログイン履歴のように横に長いもの
 *   custom … AI が自由に作ったもの（入力欄が窮屈にならないよう少し広め）
 *   normal … それ以外
 */
export type WidgetSize = "normal" | "custom" | "wide";
export const WIDGET_WIDTH: Record<WidgetSize, number> = { normal: 300, custom: 360, wide: 420 };

/** ウィジェットの幅の種類。まとめたものは、中でいちばん大きいものに合わせる */
export function widgetSize(widget: Widget): WidgetSize {
  if (widget.kind === "group") {
    return widget.items.map(widgetSize).reduce((a, b) => (WIDGET_WIDTH[b] > WIDGET_WIDTH[a] ? b : a), "normal");
  }
  if (widget.kind === "admin_logs" || widget.kind === "admin_logins") return "wide";
  return widget.kind === "custom" ? "custom" : "normal";
}
