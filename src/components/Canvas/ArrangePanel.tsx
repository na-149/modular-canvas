import { FocusEvent, KeyboardEvent, useId } from "react";
import type { PlacedWidget } from "../../api/canvas";
import { usePreferences } from "../../preferences/PreferencesProvider";
import type { ResizeView } from "./ResizeHandles";
import { MAX_SIZE, minWidgetSize } from "./minSize";

interface ArrangePanelProps {
  placed: PlacedWidget;
  onMove: (id: string, x: number, y: number) => void;
  onResize: (id: string, change: Partial<ResizeView>) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}

/**
 * 編集モードで選んだウィジェットの、位置と大きさを数字で決めるパネル（画面の右下に出す）。
 * 入れた値は、欄から出たとき（Tab・ほかを押す）か Enter で決める。Esc で元の値に戻す。
 * 幅・高さを空にすると「自動」（種類ごとの既定の幅・中身に合わせた高さ）に戻る。
 * 小さすぎる値は小さくできる限界（minSize.ts）まで、大きすぎる値は 2000px までに直す。丸の高さは幅と同じ。
 */
export default function ArrangePanel({ placed, onMove, onResize, onRemove, onClose }: ArrangePanelProps) {
  const { t } = usePreferences();
  const uid = useId();
  const min = minWidgetSize(placed.widget);
  const circle = placed.widget.shape === "circle";

  /** 数として読めなければ null（位置は元の値のまま、大きさは「自動」） */
  const read = (e: FocusEvent<HTMLInputElement>) => {
    const text = e.currentTarget.value.trim();
    if (text === "") return null;
    const n = Number(text);
    return Number.isFinite(n) ? Math.round(n) : undefined;
  };
  const commitPos = (axis: "x" | "y") => (e: FocusEvent<HTMLInputElement>) => {
    const v = read(e);
    if (v === null || v === undefined) {
      e.currentTarget.value = String(placed[axis]);
      return;
    }
    if (v === placed[axis]) return;
    onMove(placed.id, axis === "x" ? v : placed.x, axis === "y" ? v : placed.y);
  };
  const commitSize = (axis: "w" | "h") => (e: FocusEvent<HTMLInputElement>) => {
    const v = read(e);
    if (v === undefined) {
      e.currentTarget.value = placed[axis] === null ? "" : String(placed[axis]);
      return;
    }
    const next = v === null ? null : Math.min(MAX_SIZE, Math.max(min[axis], v));
    e.currentTarget.value = next === null ? "" : String(next);
    if (next === placed[axis]) return;
    onResize(placed.id, { [axis]: next });
  };
  const onKeyDown = (original: number | null) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
    } else if (e.key === "Escape") {
      e.currentTarget.value = original === null ? "" : String(original);
    }
  };

  const field = (key: "x" | "y" | "w" | "h", label: string, value: number | null, onBlur: (e: FocusEvent<HTMLInputElement>) => void, extra?: { disabled?: boolean; note?: string }) => (
    <div className="arrange__field">
      <label htmlFor={`${uid}-${key}`}>{label}</label>
      <input
        // 保存した値が変わったら（ドラッグで動かしたときなど）欄も入れ直す
        key={`${placed.id}-${key}-${value}-${extra?.disabled ? 1 : 0}`}
        id={`${uid}-${key}`}
        className="arrange__input"
        type="number"
        inputMode="numeric"
        step={1}
        defaultValue={value === null ? "" : value}
        placeholder={t("arrange.auto")}
        disabled={extra?.disabled}
        title={extra?.note}
        onBlur={onBlur}
        onKeyDown={onKeyDown(value)}
      />
    </div>
  );

  return (
    <section className="arrange" aria-label={t("arrange.label", { title: placed.widget.title })}>
      <header className="arrange__head">
        <h2 className="arrange__title">{t("arrange.title")}</h2>
        <span className="arrange__name">{placed.widget.title}</span>
        <button type="button" className="widget__icon-btn" onClick={onClose} aria-label={t("common.close")}>
          ×
        </button>
      </header>
      <fieldset className="arrange__group">
        <legend>{t("arrange.position")}</legend>
        {field("x", t("arrange.x"), placed.x, commitPos("x"))}
        {field("y", t("arrange.y"), placed.y, commitPos("y"))}
      </fieldset>
      <fieldset className="arrange__group">
        <legend>{t("arrange.size")}</legend>
        {field("w", t("arrange.w"), placed.w, commitSize("w"))}
        {circle
          ? field("h", t("arrange.h"), placed.w, () => {}, { disabled: true, note: t("arrange.circleHeight") })
          : field("h", t("arrange.h"), placed.h, commitSize("h"))}
      </fieldset>
      <p className="arrange__note">{t("arrange.note", { w: min.w, h: min.h })}</p>
      <div className="arrange__actions">
        <button
          type="button"
          className="arrange__btn"
          disabled={placed.w === null && placed.h === null}
          onClick={() => onResize(placed.id, { w: null, h: null })}
        >
          {t("arrange.reset")}
        </button>
        <button type="button" className="arrange__btn arrange__btn--danger" onClick={() => onRemove(placed.id)}>
          {t("canvas.menuRemove")}
        </button>
      </div>
    </section>
  );
}
