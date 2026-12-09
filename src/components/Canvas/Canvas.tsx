import { KeyboardEvent, PointerEvent, RefObject, useRef, useState } from "react";
import type { PlacedWidget } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import WidgetCard, { isWideWidget } from "../AiChat/Widgets";
import { isOverTrash } from "./Trash";
import "./Canvas.css";

interface CanvasProps {
  canvasRef: RefObject<HTMLElement | null>;
  widgets: PlacedWidget[];
  error: MessageKey | null;
  onBringToFront: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onStateChange: (id: string, state: WidgetState) => void;
  onWidgetChange: (id: string, widget: Widget) => void;
  onRemove: (id: string) => void;
  /** 上部バーのゴミ箱（ここまでドラッグして離すと削除） */
  trashRef: RefObject<HTMLElement | null>;
  /** ドラッグを始めた・終えた、ゴミ箱の上に入った・出たとき（ゴミ箱の強調表示に使う） */
  onDragStateChange: (state: { dragging: boolean; overTrash: boolean }) => void;
}

/** 矢印キーで動かす幅（Shift を押しながらだと大きく） */
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

/**
 * キャンバス。AI チャットから「キャンバスに置く」を押したウィジェットだけが並ぶ（ほかの情報は置かない）。
 * ウィジェットは見出しをドラッグするか、見出しを選んで矢印キーで動かせる。
 * 上部バーのゴミ箱までドラッグして離すか、見出しの「×」・Delete キーで削除する（すぐに「元に戻す」ができる）。
 */
export default function Canvas({
  canvasRef,
  widgets,
  error,
  onBringToFront,
  onMove,
  onStateChange,
  onWidgetChange,
  onRemove,
  trashRef,
  onDragStateChange,
}: CanvasProps) {
  const { t } = usePreferences();
  return (
    <main ref={canvasRef} className="home__main canvas" aria-label={t("common.canvas")}>
      {widgets.map((w) => (
        <PlacedWidgetView
          key={w.id}
          placed={w}
          onBringToFront={onBringToFront}
          onMove={onMove}
          onStateChange={onStateChange}
          onWidgetChange={onWidgetChange}
          onRemove={onRemove}
          trashRef={trashRef}
          onDragStateChange={onDragStateChange}
        />
      ))}
      {error && (
        <p className="canvas__error" role="alert">
          {t(error)}
        </p>
      )}
    </main>
  );
}

interface PlacedWidgetViewProps
  extends Pick<CanvasProps, "onBringToFront" | "onMove" | "onStateChange" | "onWidgetChange" | "onRemove" | "trashRef" | "onDragStateChange"> {
  placed: PlacedWidget;
}

function PlacedWidgetView({
  placed,
  onBringToFront,
  onMove,
  onStateChange,
  onWidgetChange,
  onRemove,
  trashRef,
  onDragStateChange,
}: PlacedWidgetViewProps) {
  const { t } = usePreferences();
  /** ドラッグ中の位置（離すまでは画面だけ動かす） */
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [overTrash, setOverTrash] = useState(false);
  const drag = useRef<{ pointerX: number; pointerY: number; x: number; y: number; moved: boolean; overTrash: boolean } | null>(null);

  const x = dragPos?.x ?? placed.x;
  const y = dragPos?.y ?? placed.y;

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return; // 見出しの「×」は動かさない
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerX: e.clientX, pointerY: e.clientY, x: placed.x, y: placed.y, moved: false, overTrash: false };
    onBringToFront(placed.id);
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.pointerX;
    const dy = e.clientY - d.pointerY;
    if (!d.moved && Math.hypot(dx, dy) < 3) return; // クリックだけなら動かさない
    const over = isOverTrash(trashRef.current, e.clientX, e.clientY);
    if (!d.moved || over !== d.overTrash) onDragStateChange({ dragging: true, overTrash: over });
    d.moved = true;
    d.overTrash = over;
    setOverTrash(over);
    setDragPos({ x: Math.max(0, d.x + dx), y: Math.max(0, d.y + dy) });
  };

  const endDrag = (drop: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      onDragStateChange({ dragging: false, overTrash: false });
      if (drop && d.overTrash) onRemove(placed.id); // ゴミ箱の上で離したら削除
      else if (drop && dragPos) onMove(placed.id, dragPos.x, dragPos.y);
    }
    setOverTrash(false);
    setDragPos(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (e.target !== e.currentTarget) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onRemove(placed.id);
      return;
    }
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    onMove(placed.id, placed.x + d[0], placed.y + d[1]);
  };

  return (
    <div
      className={`canvas__item${isWideWidget(placed.widget) ? " canvas__item--wide" : ""}${dragPos ? " canvas__item--dragging" : ""}${overTrash ? " canvas__item--trash" : ""}`}
      style={{ left: x, top: y, zIndex: placed.z }}
      onPointerDownCapture={() => onBringToFront(placed.id)}
    >
      <WidgetCard
        widget={placed.widget}
        state={placed.state}
        onStateChange={(state) => onStateChange(placed.id, state)}
        onWidgetChange={(widget) => onWidgetChange(placed.id, widget)}
        headerProps={{
          className: "canvas__handle",
          tabIndex: 0,
          title: t("canvas.moveHint"),
          "aria-label": t("canvas.moveLabel", { title: placed.widget.title }),
          onPointerDown,
          onPointerMove,
          onPointerUp: () => endDrag(true),
          onPointerCancel: () => endDrag(false),
          onKeyDown,
        }}
        actions={
          <button
            type="button"
            className="widget__icon-btn"
            onClick={() => onRemove(placed.id)}
            aria-label={t("canvas.remove", { title: placed.widget.title })}
            title={t("canvas.removeShort")}
          >
            ×
          </button>
        }
      />
    </div>
  );
}
