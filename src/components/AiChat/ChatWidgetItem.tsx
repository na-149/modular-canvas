import { PointerEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { PlaceStatus, usePlaceButton } from "../Canvas/PlaceButton";
import WidgetCard, { isWideWidget } from "./Widgets";

/** 画面の左上からの位置（px） */
export interface ViewportPoint {
  left: number;
  top: number;
}

/** チャットからキャンバスへのドラッグ（HomePage がキャンバスとつなぐ） */
export interface CanvasDropTarget {
  /** その点がキャンバスの上か */
  isOver: (clientX: number, clientY: number) => boolean;
  /** ドラッグの様子をキャンバスに知らせる（null: ドラッグしていない / false: キャンバスの外 / true: キャンバスの上） */
  onHover: (over: boolean | null) => void;
}

/** ドラッグ中の見本の幅（Canvas.css の .canvas__item と合わせる） */
const ITEM_WIDTH = 300;
const WIDE_ITEM_WIDTH = 420;
/** これだけ動かしたらドラッグとみなす（クリックと区別する） */
const DRAG_THRESHOLD = 4;

interface ChatWidgetItemProps {
  widget: Widget;
  state: WidgetState;
  onWidgetChange: (widget: Widget) => void;
  /** キャンバスに置く。at があればその位置（ドラッグで離した場所）に置く */
  onPlaceWidget: (widget: Widget, state: WidgetState, at?: ViewportPoint) => Promise<MessageKey | null>;
  canvasDrop: CanvasDropTarget;
  /** ドラッグを始めた・終えたとき（そのあいだチャットのパネルを薄くする） */
  onDraggingChange: (dragging: boolean) => void;
}

/**
 * チャットの中に届いたウィジェット。チャットの中では見本として見せるだけで、中身は操作できない（設定 ⚙ とお気に入り ☆ は使える）。
 * つかんでキャンバスまでドラッグして離すと、その場所に置く。「キャンバスに置く」ボタンでも置ける（押した回数だけ置く）。
 */
export default function ChatWidgetItem({ widget, state, onWidgetChange, onPlaceWidget, canvasDrop, onDraggingChange }: ChatWidgetItemProps) {
  const { t } = usePreferences();
  const { place, placed, pending, error } = usePlaceButton((at?: ViewportPoint) => onPlaceWidget(widget, state, at));
  const cardRef = useRef<HTMLDivElement>(null);
  /** ドラッグ中の見本の位置 */
  const [ghost, setGhost] = useState<{ left: number; top: number; over: boolean } | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  // 途中でこの部品が消えても、ドラッグの後始末をする
  useEffect(() => () => cleanup.current?.(), []);

  const width = isWideWidget(widget) ? WIDE_ITEM_WIDTH : ITEM_WIDTH;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, input, select, textarea, a")) return; // ⚙ や ☆ は押せるように
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.preventDefault(); // 文字が選択されないように
    // つかんだ点（見本はキャンバスの幅になるので、その幅に合わせて縮める）
    const grabX = (e.clientX - rect.left) * (width / rect.width);
    const grabY = Math.min(e.clientY - rect.top, 40);
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let lastOver: boolean | null = null;

    const move = (ev: globalThis.PointerEvent) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
        dragging = true;
        onDraggingChange(true);
      }
      const over = canvasDrop.isOver(ev.clientX, ev.clientY);
      if (over !== lastOver) canvasDrop.onHover((lastOver = over));
      setGhost({ left: ev.clientX - grabX, top: ev.clientY - grabY, over });
    };
    const finish = (drop: boolean) => (ev: globalThis.PointerEvent) => {
      stop();
      if (!dragging) return;
      const left = ev.clientX - grabX;
      const top = ev.clientY - grabY;
      if (drop && canvasDrop.isOver(ev.clientX, ev.clientY)) place({ left, top });
    };
    const up = finish(true);
    const cancel = finish(false);
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      cleanup.current = null;
      setGhost(null);
      if (dragging) {
        canvasDrop.onHover(null);
        onDraggingChange(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    cleanup.current = stop;
  };

  return (
    <div>
      <div
        ref={cardRef}
        className={`ai-chat__widget${ghost ? " ai-chat__widget--dragging" : ""}`}
        onPointerDown={onPointerDown}
        title={t("chat.dragHint")}
      >
        <WidgetCard widget={widget} state={state} onStateChange={() => {}} onWidgetChange={onWidgetChange} preview />
      </div>
      <div className="ai-chat__place">
        {error && (
          <span className="ai-chat__place-error" role="alert">
            {t(error)}
          </span>
        )}
        <PlaceStatus placed={placed} pending={pending} />
        {!error && placed === 0 && pending === 0 && <span className="ai-chat__place-hint">{t("chat.dragHint")}</span>}
        <button type="button" className="widget__btn" onClick={() => place()}>
          {t("chat.place")}
        </button>
      </div>

      {/* ドラッグ中の見本（キャンバスに置いたときの大きさで、指の位置についてくる） */}
      {ghost &&
        createPortal(
          <div
            className={`chat-drag-ghost${ghost.over ? " chat-drag-ghost--over" : ""}`}
            style={{ left: ghost.left, top: ghost.top, width }}
            aria-hidden="true"
          >
            <WidgetCard widget={widget} state={state} onStateChange={() => {}} preview />
          </div>,
          document.body,
        )}
    </div>
  );
}
