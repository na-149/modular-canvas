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
  counter: { w: 260, body: 107 }, // リセットは 2 段目（30px + 間 8px）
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

/**
 * 四角い形は、名前を上の真ん中、⚙・☆・× のバーを下の真ん中に置き、中身をそのあいだに置く
 * （AiChat.css の .widget:not(.widget--round) > .widget__body の上下の余白と合わせる）。
 * 上の HEAD_H と PART_MIN の中身の高さ（上下の余白 12px ずつを含む。AI が作ったもの 1 つだけは余白 0）は、見出しを上に並べていたころに測った値なので、その差を足す
 */
const TITLE_AREA = 44;
const TOOLS_AREA = 52;
const BODY_PAD_Y = 12 * 2;

/** 丸・楕円の中身を置く内側の四角の、外側に対する幅と高さの割合（AiChat.css の .widget--round > .widget__body の inset 21% 10% と合わせる） */
const ROUND_BODY_W = 0.8;
const ROUND_BODY_H = 0.58;
/** 丸・楕円の、上のふちの名前と下のふちのボタンのバーが入る高さ */
const ROUND_MIN_H = 190;

/**
 * 形に合わせた大きさにする。server/src/widgets.js の withShape と同じ計算。
 * 四角い形は、名前とバーの分の余白を足す。丸・楕円は、中身が内側の四角に入る大きさにする（丸は幅と高さの大きいほうに合わせる）
 */
function withShape(widget: Widget, box: { w: number; h: number }): { w: number; h: number } {
  if (widget.shape !== "circle" && widget.shape !== "ellipse") {
    const pad = widget.kind === "custom" ? 0 : BODY_PAD_Y;
    return { w: box.w, h: Math.min(MAX_SIZE, box.h - (HEAD_H - 2) - pad + TITLE_AREA + TOOLS_AREA) };
  }
  const w = Math.ceil(box.w / ROUND_BODY_W);
  const h = Math.max(ROUND_MIN_H, Math.ceil((box.h - HEAD_H) / ROUND_BODY_H));
  if (widget.shape === "circle") {
    const side = Math.min(MAX_SIZE, Math.max(w, h));
    return { w: side, h: side };
  }
  return { w: Math.min(MAX_SIZE, w), h: Math.min(MAX_SIZE, h) };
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
