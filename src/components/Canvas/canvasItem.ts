/**
 * キャンバスに置いたウィジェットの中から、置かれ方を知るための入れ物。
 * null ならキャンバスの外（AI チャットの見本など）。
 *   fitHeight      … AI が作ったもの 1 つだけで、高さを決めてある（中身を高さにも収まるよう縮める）
 *   onCustomHeight … AI が作ったものの中身の等倍の高さを知らせる（小さくできる限界に使う）
 */
import { createContext, useContext } from "react";

export const CanvasItemContext = createContext<{ fitHeight: boolean; onCustomHeight: (height: number) => void } | null>(null);

export const useCanvasItem = () => useContext(CanvasItemContext);
