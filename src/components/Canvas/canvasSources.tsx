/**
 * キャンバスにあるウィジェットとその今の中身を、AI が作ったウィジェット（custom）に渡すための共有の入れ物。
 * custom の sources に書かれた番号のウィジェットを、ここから探して枠の中の window.widget.sources に届ける
 * （チャットの中の見本でも、キャンバスの今の中身を見せる）。
 */
import { createContext, ReactNode, useContext } from "react";
import type { PlacedWidget } from "../../api/canvas";

const CanvasSourcesContext = createContext<readonly PlacedWidget[]>([]);

export function CanvasSourcesProvider({ widgets, children }: { widgets: readonly PlacedWidget[]; children: ReactNode }) {
  return <CanvasSourcesContext.Provider value={widgets}>{children}</CanvasSourcesContext.Provider>;
}

export const useCanvasSources = () => useContext(CanvasSourcesContext);
