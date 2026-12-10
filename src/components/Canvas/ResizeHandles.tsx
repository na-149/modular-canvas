import { PointerEvent, RefObject, useRef } from "react";
import { usePreferences } from "../../preferences/PreferencesProvider";

/** 変えられる大きさ（px。server/src/canvas.js の MIN_W・MIN_H・MAX_SIZE と合わせる） */
export const MIN_W = 200;
export const MIN_H = 80;
export const MAX_SIZE = 2000;

/** 大きさを変えている途中の位置と大きさ（キャンバスの中の px）。w・h が null なら既定の大きさのまま */
export interface ResizeView {
  x: number;
  y: number;
  w: number | null;
  h: number | null;
}

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

interface ResizeHandlesProps {
  itemRef: RefObject<HTMLDivElement | null>;
  view: ResizeView;
  /** 動かしているあいだの見た目（null: 終わった） */
  onPreview: (view: ResizeView | null) => void;
  /** 離したとき。変わった分だけを渡す */
  onCommit: (change: Partial<ResizeView>) => void;
}

const clamp = (v: number, min: number) => Math.min(MAX_SIZE, Math.max(min, Math.round(v)));

/**
 * ウィジェットのふち（上下左右と四隅）をドラッグして大きさを変えるつまみ。
 * つまみはほとんどをウィジェットの外側に出し、内側には数 px しか重ねない（見出しをつかんで動かすのを邪魔しない）。
 * 左・上のふちでは、反対側のふちが動かないよう位置も一緒に変える。
 * 上下を変えなければ高さは中身に合わせたまま、左右を変えなければ幅は既定のまま。
 * ふちをダブルクリックすると既定の大きさに戻す。
 */
export default function ResizeHandles({ itemRef, view, onPreview, onCommit }: ResizeHandlesProps) {
  const { t } = usePreferences();
  const drag = useRef<{ edge: Edge; pointerX: number; pointerY: number; origin: ResizeView; start: ResizeView & { w: number; h: number }; last: ResizeView } | null>(null);

  const onPointerDown = (edge: Edge) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = itemRef.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    // いまの見た目の大きさから始める（既定の大きさのときも）
    const start = { ...view, w: el.offsetWidth, h: el.offsetHeight };
    drag.current = { edge, pointerX: e.clientX, pointerY: e.clientY, origin: view, start, last: view };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.pointerX;
    const dy = e.clientY - d.pointerY;
    const { start, edge } = d;
    const next: ResizeView = { ...d.origin };
    if (edge.includes("e")) next.w = clamp(start.w + dx, MIN_W);
    if (edge.includes("s")) next.h = clamp(start.h + dy, MIN_H);
    if (edge.includes("w")) {
      // 左のふち：右のふちを動かさない（キャンバスの左端より外には出さない）
      const w = clamp(Math.min(start.w - dx, start.w + start.x), MIN_W);
      next.w = w;
      next.x = start.x + start.w - w;
    }
    if (edge.includes("n")) {
      const h = clamp(Math.min(start.h - dy, start.h + start.y), MIN_H);
      next.h = h;
      next.y = start.y + start.h - h;
    }
    d.last = next;
    onPreview(next);
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    onPreview(null);
    const change: Partial<ResizeView> = {};
    for (const key of ["x", "y", "w", "h"] as const) if (d.last[key] !== d.origin[key]) change[key] = d.last[key] as never;
    if (Object.keys(change).length) onCommit(change);
  };

  const onDoubleClick = () => {
    if (view.w !== null || view.h !== null) onCommit({ w: null, h: null });
  };

  return (
    <>
      {EDGES.map((edge) => (
        <div
          key={edge}
          className={`canvas__resize canvas__resize--${edge}`}
          aria-hidden="true"
          title={t("canvas.resizeHint")}
          onPointerDown={onPointerDown(edge)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
        />
      ))}
    </>
  );
}
