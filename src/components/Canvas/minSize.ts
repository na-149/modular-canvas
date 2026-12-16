/**
 * ウィジェットを小さくできる限界（ふちのドラッグ・Alt + 矢印キー）。
 * ボタンや数字が切れたり重なったりせず、見出しの名前も読める大きさを、種類ごとに画面で確かめて決めた。
 * サーバー（server/src/widgets.js の minWidgetSize）と同じ値にする。
 */
import type { PartWidget, Widget } from "../../api/chat";

/** 大きくできる限界（px） */
export const MAX_SIZE = 2000;
/** 見出し（名前・種類・⚙・☆・×）の高さと、カードの上下の線（1px ずつ） */
const HEAD_H = 41 + 2;
/** まとめたものの中の、それぞれの見出しの高さ */
const PART_HEAD_H = 30;
/** どの種類でも、見出しの名前が読める幅 */
const BASE_W = 240;
/** まとめたもの（見出しに「分ける」も並ぶ） */
const GROUP_W = 260;
/** AI が作ったものは、中身を縮めすぎると文字が読めないので、等倍の 85% までにする */
export const CUSTOM_MIN_ZOOM = 0.85;

/** 種類ごとの、いちばん小さい幅と中身の高さ（見出しを除く） */
const PART_MIN: Record<PartWidget["kind"], { w: number; body: number }> = {
  clock: { w: BASE_W, body: 69 },
  timer: { w: BASE_W, body: 129 },
  counter: { w: 260, body: 69 },
  memo: { w: BASE_W, body: 89 },
  todo: { w: BASE_W, body: 159 },
  custom: { w: 310, body: 100 }, // 310px で中身がおよそ 85%（CUSTOM_MIN_ZOOM）
  admin_logs: { w: 360, body: 180 },
  admin_logins: { w: 360, body: 180 },
  admin_users: { w: 300, body: 160 },
};

/**
 * ウィジェットを小さくできる限界（カード全体の幅・高さ）。
 * customHeight … AI が作ったもの 1 つだけのとき、その中身の等倍の高さ（分かれば、縮めすぎないように使う）
 */
export function minWidgetSize(widget: Widget, customHeight?: number | null): { w: number; h: number } {
  return withShape(widget, minBoxSize(widget, customHeight));
}

/** 丸・楕円の中身を入れる内側の四角の、外側に対する割合（AiChat.css の widget__shape-inner の inset 14.6% と合わせる） */
const ROUND_INNER = 1 - 2 * 0.146;

/**
 * 丸・楕円は、内側の四角に四角のときの限界が入る大きさにする。丸は高さが幅と同じなので、幅と高さの大きいほうに合わせる。
 * server/src/widgets.js の withShape と同じ計算
 */
function withShape(widget: Widget, box: { w: number; h: number }): { w: number; h: number } {
  if (widget.shape === "circle") {
    const side = Math.min(MAX_SIZE, Math.ceil(Math.max(box.w, box.h) / ROUND_INNER));
    return { w: side, h: side };
  }
  if (widget.shape === "ellipse") {
    return { w: Math.min(MAX_SIZE, Math.ceil(box.w / ROUND_INNER)), h: Math.min(MAX_SIZE, Math.ceil(box.h / ROUND_INNER)) };
  }
  return box;
}

/** 四角のときの限界 */
function minBoxSize(widget: Widget, customHeight?: number | null): { w: number; h: number } {
  if (widget.kind === "group") {
    // 中のどれもが、いちばん小さい大きさで縦に並べられる高さ
    const w = Math.max(GROUP_W, ...widget.items.map((item) => PART_MIN[item.kind].w));
    const h = HEAD_H + widget.items.reduce((sum, item) => sum + PART_HEAD_H + PART_MIN[item.kind].body, 0);
    return { w, h: Math.min(MAX_SIZE, h) };
  }
  const min = PART_MIN[widget.kind];
  let body = min.body;
  if (widget.kind === "custom" && customHeight) body = Math.max(body, Math.ceil(customHeight * CUSTOM_MIN_ZOOM));
  return { w: min.w, h: Math.min(MAX_SIZE, HEAD_H + body) };
}
