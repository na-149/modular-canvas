import type { RefObject } from "react";
import { usePreferences } from "../../preferences/PreferencesProvider";

/**
 * 上部バーのゴミ箱。キャンバスのウィジェットをここまでドラッグして離すと削除する。
 *   dragging … ウィジェットを動かしているあいだ（少し強調して、ここに捨てられることを知らせる）
 *   over     … ゴミ箱の上にいるとき（離すと削除されることを、もっと強く知らせる）
 * 当たり判定は Canvas.tsx（isOverTrash）が trashRef の位置で行う。
 */
export default function Trash({
  trashRef,
  dragging,
  over,
}: {
  trashRef: RefObject<HTMLDivElement | null>;
  dragging: boolean;
  over: boolean;
}) {
  const { t } = usePreferences();
  return (
    <div
      ref={trashRef}
      className={`trash${dragging ? " trash--ready" : ""}${over ? " trash--over" : ""}`}
      title={t("trash.hint")}
      role="img"
      aria-label={t("trash.hint")}
    >
      <TrashIcon />
      <span className="trash__label" aria-hidden="true">
        {over ? t("trash.drop") : dragging ? t("trash.dragHere") : t("trash.label")}
      </span>
    </div>
  );
}

/** ゴミ箱の上か（少し外側まで含めて、入れやすくする） */
export function isOverTrash(trash: HTMLElement | null, x: number, y: number) {
  if (!trash) return false;
  const r = trash.getBoundingClientRect();
  const margin = 12;
  return x >= r.left - margin && x <= r.right + margin && y >= r.top - margin && y <= r.bottom + margin;
}

function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}
