import { CSSProperties, KeyboardEvent, PointerEvent, RefObject, useMemo, useRef, useState } from "react";
import type { PlacedWidget } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import WidgetCard, { hasCustomWidget, isWideWidget } from "../AiChat/Widgets";
import { isOverTrash } from "./Trash";
import { CanvasItemContext } from "./canvasItem";
import ResizeHandles, { ResizeView } from "./ResizeHandles";
import { MAX_SIZE, minWidgetSize } from "./minSize";
import "./Canvas.css";

interface CanvasProps {
  canvasRef: RefObject<HTMLElement | null>;
  widgets: PlacedWidget[];
  error: MessageKey | null;
  onBringToFront: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  /** ふちをドラッグして大きさを変えたとき（左・上のふちでは位置も変わる。null は既定の大きさに戻す） */
  onResize: (id: string, change: Partial<ResizeView>) => void;
  onStateChange: (id: string, state: WidgetState) => void;
  onWidgetChange: (id: string, widget: Widget) => void;
  onRemove: (id: string) => void;
  /** ウィジェットを別のウィジェットに重ねて離したとき（1 枚にまとめる） */
  onCombine: (sourceId: string, targetId: string) => void;
  /** まとめたものの「分ける」 */
  onSplit: (id: string) => void;
  /** 上部バーのゴミ箱（ここまでドラッグして離すと削除） */
  trashRef: RefObject<HTMLElement | null>;
  /** ドラッグを始めた・終えた、ゴミ箱の上に入った・出たとき（ゴミ箱の強調表示に使う） */
  onDragStateChange: (state: { dragging: boolean; overTrash: boolean }) => void;
  /** ゴミ箱に入れて削除したとき（ゴミ箱のアニメーションに使う） */
  onTrashDrop: () => void;
  /** AI チャットのウィジェットをドラッグしているとき（null: していない / false: キャンバスの外 / true: キャンバスの上） */
  dropHover: boolean | null;
}

/** 1 枚にまとめられる数（server/src/widgets.js の MAX_GROUP_ITEMS と合わせる） */
const MAX_GROUP_ITEMS = 6;
const partCount = (w: PlacedWidget) => (w.widget.kind === "group" ? w.widget.items.length : 1);

/** 重ねている先（ドラッグ中に、つかんでいる点の下にあるほかのウィジェット） */
interface MergeHover {
  targetId: string;
  /** まとめると数が多すぎる */
  full: boolean;
}

/** 矢印キーで動かす幅（Shift を押しながらだと大きく） */
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

/**
 * キャンバス。AI チャットから「キャンバスに置く」を押したウィジェットだけが並ぶ（ほかの情報は置かない）。
 * ウィジェットは見出しをドラッグするか、見出しを選んで矢印キーで動かせる。
 * 上部バーのゴミ箱までドラッグして離すか、見出しの「×」・Delete キーで削除する（すぐに「元に戻す」ができる）。
 * ほかのウィジェットの上までドラッグして離すと、1 枚にまとまる（見出しの「分ける」で元に戻せる）。
 * ふちをドラッグすると大きさを変えられる（見出しを選んで Alt + 矢印キーでも。ふちのダブルクリックで元の大きさ）。
 */
export default function Canvas({
  canvasRef,
  widgets,
  error,
  onBringToFront,
  onMove,
  onResize,
  onStateChange,
  onWidgetChange,
  onRemove,
  onCombine,
  onSplit,
  trashRef,
  onDragStateChange,
  onTrashDrop,
  dropHover,
}: CanvasProps) {
  const { t } = usePreferences();
  const [merge, setMerge] = useState<MergeHover | null>(null);
  /** つかんでいる点の下にあるほかのウィジェット（まとめる先）を探す */
  const findMergeTarget = (sourceId: string, clientX: number, clientY: number): MergeHover | null => {
    for (const el of document.elementsFromPoint(clientX, clientY)) {
      const id = (el.closest(".canvas__item[data-widget-id]") as HTMLElement | null)?.dataset.widgetId;
      if (!id || id === sourceId) continue;
      const source = widgets.find((w) => w.id === sourceId);
      const target = widgets.find((w) => w.id === id);
      if (!source || !target) return null;
      return { targetId: id, full: partCount(source) + partCount(target) > MAX_GROUP_ITEMS };
    }
    return null;
  };
  return (
    <main
      ref={canvasRef}
      className={`home__main canvas${dropHover !== null ? " canvas--drop-ready" : ""}${dropHover ? " canvas--drop-over" : ""}`}
      aria-label={t("common.canvas")}
    >
      {dropHover !== null && (
        <p className="canvas__drop-hint" aria-hidden="true">
          {t(dropHover ? "canvas.dropRelease" : "canvas.dropHere")}
        </p>
      )}
      {widgets.map((w) => (
        <PlacedWidgetView
          key={w.id}
          placed={w}
          onBringToFront={onBringToFront}
          onMove={onMove}
          onResize={onResize}
          onStateChange={onStateChange}
          onWidgetChange={onWidgetChange}
          onRemove={onRemove}
          onCombine={onCombine}
          onSplit={onSplit}
          findMergeTarget={findMergeTarget}
          onMergeHover={setMerge}
          mergeState={merge?.targetId === w.id ? (merge.full ? "full" : "ready") : null}
          canvasRef={canvasRef}
          trashRef={trashRef}
          onDragStateChange={onDragStateChange}
          onTrashDrop={onTrashDrop}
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
  extends Pick<
    CanvasProps,
    | "canvasRef"
    | "onBringToFront"
    | "onMove"
    | "onResize"
    | "onStateChange"
    | "onWidgetChange"
    | "onRemove"
    | "onCombine"
    | "onSplit"
    | "trashRef"
    | "onDragStateChange"
    | "onTrashDrop"
  > {
  placed: PlacedWidget;
  findMergeTarget: (sourceId: string, clientX: number, clientY: number) => MergeHover | null;
  onMergeHover: (hover: MergeHover | null) => void;
  /** ほかのウィジェットがこの上に重ねられている（ready: 離すとまとまる / full: 数が多すぎてまとめられない） */
  mergeState: "ready" | "full" | null;
}

/** ゴミ箱に吸い込まれるアニメーションの長さ（Canvas.css の .canvas__item--disposing と合わせる） */
const DISPOSE_MS = 320;

const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * キャンバスに置いた 1 つのウィジェット。
 * ドラッグ中は画面に固定した位置（position: fixed）で描くので、上部バーの上にも重ねて動かせる。
 * 離したらキャンバスの中の位置に直して保存する。ゴミ箱の上で離したら、吸い込まれるアニメーションのあとで削除する。
 */
function PlacedWidgetView({
  placed,
  canvasRef,
  onBringToFront,
  onMove,
  onResize,
  onStateChange,
  onWidgetChange,
  onRemove,
  onCombine,
  onSplit,
  findMergeTarget,
  onMergeHover,
  mergeState,
  trashRef,
  onDragStateChange,
  onTrashDrop,
}: PlacedWidgetViewProps) {
  const { t } = usePreferences();
  const itemRef = useRef<HTMLDivElement>(null);
  /** ドラッグ中の位置（画面の左上から。離すまでは画面だけ動かす） */
  const [dragView, setDragView] = useState<{ left: number; top: number; grabX: number; grabY: number } | null>(null);
  const [overTrash, setOverTrash] = useState(false);
  /** ゴミ箱へ吸い込まれる動き（ゴミ箱の真ん中までのずれ） */
  const [disposing, setDisposing] = useState<{ dx: number; dy: number } | null>(null);
  const drag = useRef<{
    pointerX: number;
    pointerY: number;
    left: number;
    top: number;
    /** つかんだ点（ウィジェットの左上から）。小さくなるときはこの点に向かって縮む */
    grabX: number;
    grabY: number;
    moved: boolean;
    overTrash: boolean;
    merge: MergeHover | null;
  } | null>(null);
  const [merging, setMerging] = useState(false);
  /** ふちをドラッグして大きさを変えている途中の見た目（離すまでは画面だけ変える） */
  const [resizeView, setResizeView] = useState<ResizeView | null>(null);
  /** AI が作ったもの 1 つだけのとき、その中身の等倍の高さ（小さくできる限界に使う） */
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const min = minWidgetSize(placed.widget, placed.widget.kind === "custom" ? customHeight : null);
  const view = resizeView ?? { x: placed.x, y: placed.y, w: placed.w, h: placed.h };
  // 前に保存した大きさが限界より小さくても（中身が増えたときなど）、限界までは広げて出す
  const shown: ResizeView = {
    ...view,
    w: view.w === null ? null : Math.max(view.w, min.w),
    h: view.h === null ? null : Math.max(view.h, min.h),
  };
  const fitHeight = placed.h !== null && placed.widget.kind === "custom";
  const itemContext = useMemo(() => ({ fitHeight, onCustomHeight: setCustomHeight }), [fitHeight]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || disposing || (e.target as HTMLElement).closest("button")) return; // 見出しの「×」などは動かさない
    const rect = itemRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      left: rect.left,
      top: rect.top,
      grabX: e.clientX - rect.left,
      grabY: e.clientY - rect.top,
      moved: false,
      overTrash: false,
      merge: null,
    };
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
    const merge = over ? null : findMergeTarget(placed.id, e.clientX, e.clientY);
    if (merge?.targetId !== d.merge?.targetId || merge?.full !== d.merge?.full) onMergeHover(merge);
    d.merge = merge;
    setMerging(!!merge && !merge.full);
    setDragView({ left: d.left + dx, top: d.top + dy, grabX: d.grabX, grabY: d.grabY });
  };

  const endDrag = (drop: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    onDragStateChange({ dragging: false, overTrash: false });
    if (d.merge) onMergeHover(null);
    setMerging(false);

    if (drop && d.merge && !d.merge.full && !d.overTrash) {
      // ほかのウィジェットの上で離した：1 枚にまとめる（このウィジェットは消え、相手の場所に入る）
      setDragView(null);
      onCombine(placed.id, d.merge.targetId);
      return;
    }

    if (drop && d.overTrash) {
      // ゴミ箱の上で離した：ゴミ箱の真ん中へ吸い込まれてから削除する
      const trash = trashRef.current?.getBoundingClientRect();
      if (!trash || !dragView || prefersReducedMotion()) {
        onTrashDrop();
        onRemove(placed.id);
        return;
      }
      setDisposing({
        dx: trash.left + trash.width / 2 - (dragView.left + d.grabX),
        dy: trash.top + trash.height / 2 - (dragView.top + d.grabY),
      });
      setTimeout(() => {
        onTrashDrop();
        onRemove(placed.id);
      }, DISPOSE_MS);
      return;
    }

    if (drop && dragView) {
      // 画面の位置をキャンバスの中の位置に直す（上部バーの上で離したときは、キャンバスの上の端に置く）
      const canvas = canvasRef.current;
      if (canvas) {
        const c = canvas.getBoundingClientRect();
        onMove(placed.id, dragView.left - c.left - canvas.clientLeft + canvas.scrollLeft, dragView.top - c.top - canvas.clientTop + canvas.scrollTop);
      }
    }
    setOverTrash(false);
    setDragView(null);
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
    if (e.altKey && e.key in delta) {
      // Alt + 矢印キー：右・下で大きく、左・上で小さく
      const el = itemRef.current;
      if (!el) return;
      e.preventDefault();
      const [dw, dh] = delta[e.key];
      const clampSize = (v: number, min: number) => Math.min(MAX_SIZE, Math.max(min, v));
      onResize(placed.id, dw ? { w: clampSize(el.offsetWidth + dw, min.w) } : { h: clampSize(el.offsetHeight + dh, min.h) });
      return;
    }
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

  const isGroup = placed.widget.kind === "group";
  const floating = dragView !== null;
  const style: CSSProperties = floating
    ? {
        position: "fixed",
        left: dragView.left,
        top: dragView.top,
        transformOrigin: `${dragView.grabX}px ${dragView.grabY}px`,
        width: placed.w ?? undefined,
        height: placed.h ?? undefined,
        transform: disposing ? `translate(${disposing.dx}px, ${disposing.dy}px) scale(0.05) rotate(-12deg)` : undefined,
      }
    : { left: shown.x, top: shown.y, width: shown.w ?? undefined, height: shown.h ?? undefined, zIndex: placed.z };

  return (
    <div
      ref={itemRef}
      data-widget-id={placed.id}
      className={
        "canvas__item" +
        (isWideWidget(placed.widget) ? " canvas__item--wide" : hasCustomWidget(placed.widget) ? " canvas__item--custom" : "") +
        (floating ? " canvas__item--dragging" : "") +
        (shown.h !== null ? " canvas__item--fixed-height" : "") +
        (resizeView ? " canvas__item--resizing" : "") +
        (overTrash ? " canvas__item--trash" : "") +
        (disposing ? " canvas__item--disposing" : "") +
        (merging ? " canvas__item--merging" : "") +
        (mergeState ? ` canvas__item--merge-${mergeState}` : "")
      }
      style={style}
      onPointerDownCapture={() => onBringToFront(placed.id)}
    >
      {mergeState && (
        <p className="canvas__merge-hint" aria-hidden="true">
          {t(mergeState === "ready" ? "canvas.mergeRelease" : "canvas.mergeFull", { max: MAX_GROUP_ITEMS })}
        </p>
      )}
      {!floating && !disposing && (
        <ResizeHandles itemRef={itemRef} view={shown} minW={min.w} minH={min.h} onPreview={setResizeView} onCommit={(change) => onResize(placed.id, change)} />
      )}
      <CanvasItemContext.Provider value={itemContext}>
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
          <>
          {isGroup && (
            <button
              type="button"
              className="widget__icon-btn widget__icon-btn--text"
              onClick={() => onSplit(placed.id)}
              aria-label={t("canvas.split", { title: placed.widget.title })}
              title={t("canvas.splitHint")}
            >
              {t("canvas.splitShort")}
            </button>
          )}
          <button
            type="button"
            className="widget__icon-btn"
            onClick={() => onRemove(placed.id)}
            aria-label={t("canvas.remove", { title: placed.widget.title })}
            title={t("canvas.removeShort")}
          >
            ×
          </button>
          </>
        }
      />
      </CanvasItemContext.Provider>
    </div>
  );
}
