import { CSSProperties, KeyboardEvent, PointerEvent, RefObject, useMemo, useRef, useState, WheelEvent } from "react";
import ArrangePanel from "./ArrangePanel";
import { useConfirmDelete } from "../ConfirmDialog/ConfirmDialog";
import type { PlacedWidget } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import WidgetCard, { isRoundShape, widgetSize } from "../AiChat/Widgets";
import { isOverTrash } from "./Trash";
import { CanvasItemContext } from "./canvasItem";
import ResizeHandles, { Edge, ResizeView } from "./ResizeHandles";
import { MAX_SIZE, minWidgetSize } from "./minSize";
import type { CanvasView } from "./useCanvas";
import "./Canvas.css";
import "./CanvasView.css";

interface CanvasProps {
  canvasRef: RefObject<HTMLElement | null>;
  widgets: PlacedWidget[];
  /** いま見ている場所（画面の左上に来る、シートの原点からの位置） */
  pan: CanvasView;
  onPanChange: (pan: CanvasView) => void;
  /** ウィジェットを画面の下のシートのタブまでドラッグして離したとき（そのシートへ移す） */
  onMoveToSheet: (id: string, sheetId: string) => void;
  /** ドラッグ中に、シートのタブの上に入った・出たとき（タブの強調表示に使う） */
  onSheetHover: (sheetId: string | null) => void;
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
  /** 編集モード（位置・大きさ・設定を変える）。false のときは中身を使うだけ */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}

/** 丸のつまみ（高さは幅で決まるので左右だけ） */
const CIRCLE_EDGES: Edge[] = ["e", "w"];

/** 1 枚にまとめられる数（server/src/widgets.js の MAX_GROUP_ITEMS と合わせる） */
const MAX_GROUP_ITEMS = 6;
const partCount = (w: PlacedWidget) => (w.widget.kind === "group" ? w.widget.items.length : 1);

/** 重ねている先（ドラッグ中に、つかんでいる点の下にあるほかのウィジェット） */
interface MergeHover {
  targetId: string;
  /** まとめると数が多すぎる */
  full: boolean;
}

/** 矢印キーでキャンバスの見る場所を動かす幅（Shift を押しながらだと大きく） */
const PAN_STEP = 64;
const PAN_STEP_LARGE = 320;

/** 矢印キーで動かす幅（Shift を押しながらだと大きく） */
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

/**
 * キャンバス。AI チャットから「キャンバスに置く」を押したウィジェットだけが並ぶ（ほかの情報は置かない）。
 * ふだん（使うモード）は中身を使うだけで、ウィジェットは動かない。編集モード（editing）にすると、
 * 中身は押せなくなり、ウィジェットのどこをつかんでも動かせ、⚙・削除・分ける・ふちのつまみが出る。
 * 編集モードでウィジェットを選ぶと、右下のパネル（ArrangePanel）で位置と大きさを数字でも決められる。
 * 以下は編集モードでの操作。
 * ウィジェットはドラッグするか、選んで矢印キーで動かせる。
 * 上部バーのゴミ箱までドラッグして離すか、見出しの「×」・Delete キーで削除する（どれも確認画面を出す。すぐに「元に戻す」もできる）。
 * ほかのウィジェットの上までドラッグして離すと、1 枚にまとまる（見出しの「分ける」で元に戻せる）。
 * ふちをドラッグすると大きさを変えられる（見出しを選んで Alt + 矢印キーでも。ふちのダブルクリックで元の大きさ）。
 * キャンバスには果てがない。何もない所をドラッグするか、ホイール（Shift で横）・矢印キーで見る場所を動かす。
 * 画面の下のシートのタブまでドラッグして離すと、そのシートへ移る。
 */
export default function Canvas({
  canvasRef,
  widgets,
  pan,
  onPanChange,
  onMoveToSheet,
  onSheetHover,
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
  editing,
  onEditingChange,
}: CanvasProps) {
  const { t } = usePreferences();
  /** 編集モードで選んでいるウィジェット（位置と大きさのパネルに出す） */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = editing ? (widgets.find((w) => w.id === selectedId) ?? null) : null;
  const confirmDelete = useConfirmDelete();
  /** 削除してよいか確認する（どの消し方でも、必ず確認画面を出す） */
  const confirmRemove = (id: string) => {
    const target = widgets.find((w) => w.id === id);
    return target ? confirmDelete(t("confirm.widget", { title: target.widget.title })) : Promise.resolve(false);
  };
  const requestRemove = async (id: string) => {
    if (await confirmRemove(id)) onRemove(id);
  };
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
  /** 何もない所をドラッグして、見る場所を動かしている途中 */
  const panDrag = useRef<{ pointerX: number; pointerY: number; start: CanvasView } | null>(null);
  const [panning, setPanning] = useState(false);
  const onlyBackground = (target: EventTarget) => !(target as HTMLElement).closest(".canvas__item, .canvas__error, .canvas__drop-hint");
  const onPanStart = (e: PointerEvent<HTMLElement>) => {
    if ((e.button !== 0 && e.button !== 1) || !onlyBackground(e.target)) return;
    if (e.button === 0) setSelectedId(null); // 何もない所を押したら、選んでいたものを外す
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    panDrag.current = { pointerX: e.clientX, pointerY: e.clientY, start: pan };
    setPanning(true);
  };
  const onPanMove = (e: PointerEvent<HTMLElement>) => {
    const d = panDrag.current;
    if (!d) return;
    onPanChange({ x: d.start.x - (e.clientX - d.pointerX), y: d.start.y - (e.clientY - d.pointerY) });
  };
  const onPanEnd = () => {
    panDrag.current = null;
    setPanning(false);
  };
  const onWheel = (e: WheelEvent<HTMLElement>) => {
    // ウィジェットの中（一覧のスクロールなど）と、Ctrl（ブラウザの拡大）はそのまま
    if (e.ctrlKey || !onlyBackground(e.target)) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
    const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
    onPanChange({ x: pan.x + dx, y: pan.y + dy });
  };
  const onCanvasKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    const step = e.shiftKey ? PAN_STEP_LARGE : PAN_STEP;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    onPanChange({ x: pan.x + d[0], y: pan.y + d[1] });
  };

  return (
    <>
    <main
      ref={canvasRef}
      className={`home__main canvas${dropHover !== null ? " canvas--drop-ready" : ""}${dropHover ? " canvas--drop-over" : ""}${panning ? " canvas--panning" : ""}${editing ? " canvas--editing" : ""}`}
      aria-label={t("common.canvas")}
      title={t("canvas.panHint")}
      tabIndex={0}
      // 点の模様も一緒に動かして、動いたことが分かるようにする
      style={{ backgroundPosition: `${-pan.x}px ${-pan.y}px` }}
      onPointerDown={onPanStart}
      onPointerMove={onPanMove}
      onPointerUp={onPanEnd}
      onPointerCancel={onPanEnd}
      onWheel={onWheel}
      onKeyDown={onCanvasKeyDown}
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
          pan={pan}
          onMoveToSheet={onMoveToSheet}
          onSheetHover={onSheetHover}
          onBringToFront={onBringToFront}
          onMove={onMove}
          onResize={onResize}
          onStateChange={onStateChange}
          onWidgetChange={onWidgetChange}
          onRemove={onRemove}
          requestRemove={requestRemove}
          confirmRemove={confirmRemove}
          onCombine={onCombine}
          onSplit={onSplit}
          findMergeTarget={findMergeTarget}
          onMergeHover={setMerge}
          mergeState={merge?.targetId === w.id ? (merge.full ? "full" : "ready") : null}
          canvasRef={canvasRef}
          trashRef={trashRef}
          onDragStateChange={onDragStateChange}
          onTrashDrop={onTrashDrop}
          editing={editing}
          selected={selected?.id === w.id}
          onSelect={setSelectedId}
          onStartEditing={() => {
            onEditingChange(true);
            setSelectedId(w.id);
          }}
        />
      ))}
      {error && (
        <p className="canvas__error" role="alert">
          {t(error)}
        </p>
      )}
    </main>
    {editing && (
      <div className="canvas__edit-bar" role="status">
        <span>{t("canvas.editBanner")}</span>
        <button type="button" className="canvas__edit-done" onClick={() => onEditingChange(false)}>
          {t("canvas.editDone")}
        </button>
      </div>
    )}
    {selected && (
      <ArrangePanel placed={selected} onMove={onMove} onResize={onResize} onRemove={requestRemove} onClose={() => setSelectedId(null)} />
    )}
    </>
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
    | "pan"
    | "onMoveToSheet"
    | "onSheetHover"
  > {
  placed: PlacedWidget;
  /** 確認画面を出してから削除する（×・メニュー・Delete キー） */
  requestRemove: (id: string) => void;
  /** 削除してよいか確認する（ゴミ箱で離したとき。吸い込まれる動きは確認のあとで出す） */
  confirmRemove: (id: string) => Promise<boolean>;
  findMergeTarget: (sourceId: string, clientX: number, clientY: number) => MergeHover | null;
  onMergeHover: (hover: MergeHover | null) => void;
  /** ほかのウィジェットがこの上に重ねられている（ready: 離すとまとまる / full: 数が多すぎてまとめられない） */
  mergeState: "ready" | "full" | null;
  editing: boolean;
  /** 編集モードで選んでいる */
  selected: boolean;
  onSelect: (id: string) => void;
  /** 使うモードの右クリックのメニューから、編集モードにする（このウィジェットを選ぶ） */
  onStartEditing: () => void;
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
  pan,
  onMoveToSheet,
  onSheetHover,
  canvasRef,
  onBringToFront,
  onMove,
  onResize,
  onStateChange,
  onWidgetChange,
  onRemove,
  requestRemove,
  confirmRemove,
  onCombine,
  onSplit,
  findMergeTarget,
  onMergeHover,
  mergeState,
  trashRef,
  onDragStateChange,
  onTrashDrop,
  editing,
  selected,
  onSelect,
  onStartEditing,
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
    /** 上にあるシートのタブ（離すとそのシートへ移す） */
    sheet: string | null;
  } | null>(null);
  const [toSheet, setToSheet] = useState(false);
  const [merging, setMerging] = useState(false);
  /** ふちをドラッグして大きさを変えている途中の見た目（離すまでは画面だけ変える） */
  const [resizeView, setResizeView] = useState<ResizeView | null>(null);
  /** AI が作ったもの 1 つだけのとき、その中身の等倍の高さ（小さくできる限界に使う） */
  const [customHeight, setCustomHeight] = useState<number | null>(null);
  const min = minWidgetSize(placed.widget, placed.widget.kind === "custom" ? customHeight : null);
  // 丸は高さを幅に合わせる（保存した高さは使わない）
  const circle = placed.widget.shape === "circle";
  const base = resizeView ?? { x: placed.x, y: placed.y, w: placed.w, h: placed.h };
  const view = circle ? { ...base, h: null } : base;
  // 前に保存した大きさが限界より小さくても（中身が増えたときなど）、限界までは広げて出す。
  // 丸・楕円は既定の幅（CSS の 300px など）だと中身が入らないので、幅を決めていなくても限界の幅にする。
  // 楕円は高さを決めていなければ横 3：縦 2 にし、中身が入らないときは限界の高さまで伸ばす
  const shownW = view.w === null ? (isRoundShape(placed.widget.shape) ? min.w : null) : Math.max(view.w, min.w);
  const shown: ResizeView = {
    ...view,
    w: shownW,
    h:
      view.h !== null
        ? Math.max(view.h, min.h)
        : placed.widget.shape === "ellipse" && shownW !== null
          ? Math.min(MAX_SIZE, Math.max(Math.round((shownW * 2) / 3), min.h))
          : null,
  };
  // 高さを決めていない楕円は、ふちのドラッグ中も横 3：縦 2 のままにする（つまみには高さを決めていないと伝える）
  const handlesView = placed.widget.shape === "ellipse" && view.h === null ? { ...shown, h: null } : shown;
  const fitHeight = placed.h !== null && placed.widget.kind === "custom";
  const itemContext = useMemo(() => ({ fitHeight, onCustomHeight: setCustomHeight }), [fitHeight]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || disposing || (e.target as HTMLElement).closest("button")) return; // 見出しの「×」などは動かさない
    const rect = itemRef.current?.getBoundingClientRect();
    if (!rect) return;
    onSelect(placed.id);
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
      sheet: null,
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
    // 画面の下のシートのタブの上か（開いているシートのタブは除く）
    const tab = over
      ? null
      : (document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest<HTMLElement>("[data-sheet-id]")).find(Boolean) ?? null);
    const sheet = tab && tab.dataset.sheetId !== placed.sheetId ? tab.dataset.sheetId! : null;
    if (sheet !== d.sheet) onSheetHover(sheet);
    d.sheet = sheet;
    setToSheet(!!sheet);
    const merge = over || sheet ? null : findMergeTarget(placed.id, e.clientX, e.clientY);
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
    if (d.sheet) onSheetHover(null);
    setToSheet(false);

    if (drop && d.sheet) {
      // シートのタブの上で離した：そのシートへ移す（このシートからは消える）
      setDragView(null);
      onMoveToSheet(placed.id, d.sheet);
      return;
    }

    if (drop && d.merge && !d.merge.full && !d.overTrash) {
      // ほかのウィジェットの上で離した：1 枚にまとめる（このウィジェットは消え、相手の場所に入る）
      setDragView(null);
      onCombine(placed.id, d.merge.targetId);
      return;
    }

    if (drop && d.overTrash) {
      // ゴミ箱の上で離した：確認画面を出し、削除するならゴミ箱の真ん中へ吸い込まれてから削除する。
      // 確認しているあいだはゴミ箱の上に置いたままにし、キャンセルしたら元の場所に戻す
      const view = dragView;
      void confirmRemove(placed.id).then((ok) => {
        if (!ok) {
          setOverTrash(false);
          setDragView(null);
          return;
        }
        const trash = trashRef.current?.getBoundingClientRect();
        if (!trash || !view || prefersReducedMotion()) {
          onTrashDrop();
          onRemove(placed.id);
          return;
        }
        setDisposing({
          dx: trash.left + trash.width / 2 - (view.left + d.grabX),
          dy: trash.top + trash.height / 2 - (view.top + d.grabY),
        });
        setTimeout(() => {
          onTrashDrop();
          onRemove(placed.id);
        }, DISPOSE_MS);
      });
      return;
    }

    if (drop && dragView) {
      // 画面の位置をキャンバスの中の位置に直す（上部バーの上で離したときは、キャンバスの上の端に置く）
      const canvas = canvasRef.current;
      if (canvas) {
        const c = canvas.getBoundingClientRect();
        // 見えている所より上には置かない（上部バーの上で離しても、見失わないように）
        onMove(placed.id, dragView.left - c.left - canvas.clientLeft + pan.x, Math.max(pan.y, dragView.top - c.top - canvas.clientTop + pan.y));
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
      if (circle && dh) return; // 丸の高さは幅で決まる
      const clampSize = (v: number, min: number) => Math.min(MAX_SIZE, Math.max(min, v));
      onResize(placed.id, dw ? { w: clampSize(el.offsetWidth + dw, min.w) } : { h: clampSize(el.offsetHeight + dh, min.h) });
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      requestRemove(placed.id);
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
        width: shown.w ?? undefined,
        height: shown.h ?? undefined,
        transform: disposing ? `translate(${disposing.dx}px, ${disposing.dy}px) scale(0.05) rotate(-12deg)` : undefined,
      }
    : { left: shown.x - pan.x, top: shown.y - pan.y, width: shown.w ?? undefined, height: shown.h ?? undefined, zIndex: placed.z };

  return (
    <div
      ref={itemRef}
      data-widget-id={placed.id}
      className={
        "canvas__item" +
        // 幅はウィジェットの種類で決める（まとめたものは中でいちばん大きいものに合わせる）
        ` canvas__item--${widgetSize(placed.widget)}` +
        (floating ? " canvas__item--dragging" : "") +
        (shown.h !== null ? " canvas__item--fixed-height" : "") +
        (resizeView ? " canvas__item--resizing" : "") +
        (overTrash ? " canvas__item--trash" : "") +
        (disposing ? " canvas__item--disposing" : "") +
        (merging ? " canvas__item--merging" : "") +
        (toSheet ? " canvas__item--to-sheet" : "") +
        (mergeState ? ` canvas__item--merge-${mergeState}` : "") +
        (selected ? " canvas__item--selected" : "")
      }
      style={style}
      onPointerDownCapture={() => onBringToFront(placed.id)}
    >
      {mergeState && (
        <p className="canvas__merge-hint" aria-hidden="true">
          {t(mergeState === "ready" ? "canvas.mergeRelease" : "canvas.mergeFull", { max: MAX_GROUP_ITEMS })}
        </p>
      )}
      {editing && !floating && !disposing && (
        <ResizeHandles
          itemRef={itemRef}
          view={handlesView}
          minW={min.w}
          minH={min.h}
          onPreview={setResizeView}
          onCommit={(change) => onResize(placed.id, change)}
          edges={circle ? CIRCLE_EDGES : undefined}
        />
      )}
      <CanvasItemContext.Provider value={itemContext}>
      <WidgetCard
        widget={placed.widget}
        state={placed.state}
        onStateChange={(state) => onStateChange(placed.id, state)}
        // 設定（⚙）・つかんで動かす・削除・分けるは編集モードだけ
        onWidgetChange={editing ? (widget) => onWidgetChange(placed.id, widget) : undefined}
        // タイマーの時間のように、中身から直接変えるものは使うモードでも変えられる
        onContentChange={(widget) => onWidgetChange(placed.id, widget)}
        headerProps={
          editing
            ? {
                className: "canvas__handle",
                tabIndex: 0,
                title: t("canvas.moveHint"),
                "aria-label": t("canvas.moveLabel", { title: placed.widget.title }),
                onPointerDown,
                onPointerMove,
                onPointerUp: () => endDrag(true),
                onPointerCancel: () => endDrag(false),
                onKeyDown,
                onFocus: (e) => e.target === e.currentTarget && onSelect(placed.id),
              }
            : undefined
        }
        menuItems={
          editing
            ? [
                ...(isGroup ? [{ key: "split", label: t("canvas.splitShort"), onSelect: () => onSplit(placed.id) }] : []),
                { key: "remove", label: t("canvas.menuRemove"), onSelect: () => requestRemove(placed.id), danger: true },
              ]
            : [{ key: "edit", label: t("canvas.menuEdit"), onSelect: onStartEditing }]
        }
        actions={
          editing && (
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
            onClick={() => requestRemove(placed.id)}
            aria-label={t("canvas.remove", { title: placed.widget.title })}
            title={t("canvas.removeShort")}
          >
            ×
          </button>
          </>
          )
        }
      />
      </CanvasItemContext.Provider>
    </div>
  );
}
