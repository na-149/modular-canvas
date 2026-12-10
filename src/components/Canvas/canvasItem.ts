/**
 * キャンバスに置いたウィジェットの中から、置かれ方を知るための入れ物。
 * null ならキャンバスの外（AI チャットの見本など）。
 *   fitHeight … AI が作ったもの 1 つだけで、高さを決めてある（中身を高さにも収まるよう縮める）
 */
import { createContext, useContext } from "react";

export const CanvasItemContext = createContext<{ fitHeight: boolean } | null>(null);

export const useCanvasItem = () => useContext(CanvasItemContext);
