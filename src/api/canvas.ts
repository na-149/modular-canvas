/**
 * キャンバスに置いたウィジェットの API（server/src/canvas.js）。
 */
import type { Widget, WidgetState } from "./chat";

export interface PlacedWidget {
  id: string;
  widget: Widget;
  state: WidgetState;
  x: number;
  y: number;
  z: number;
}

/** code の例: login_required / too_many_widgets / invalid_widget / invalid_state / not_found / failed / network */
export class CanvasError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
  ) {
    super(code);
    this.name = "CanvasError";
  }
}

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/canvas${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      keepalive: method === "PATCH", // ページを閉じる直前の保存も届くように
    });
  } catch {
    throw new CanvasError("network", 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CanvasError(data.code ?? "failed", res.status);
  return data as T;
}

export const listWidgets = (token: string) =>
  call<{ widgets: PlacedWidget[] }>(token, "GET", "/widgets").then((r) => r.widgets);

export const placeWidget = (token: string, widget: Widget, state: WidgetState, x: number, y: number) =>
  call<{ widget: PlacedWidget }>(token, "POST", "/widgets", { widget, state: state ?? undefined, x, y }).then((r) => r.widget);

export const updateWidget = (
  token: string,
  id: string,
  change: { x?: number; y?: number; front?: boolean; state?: WidgetState },
) => call<{ widget: PlacedWidget }>(token, "PATCH", `/widgets/${id}`, change).then((r) => r.widget);

export const removeWidget = (token: string, id: string) => call<void>(token, "DELETE", `/widgets/${id}`);
