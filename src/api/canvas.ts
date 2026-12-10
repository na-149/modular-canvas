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
  /** ふちをドラッグして変えた幅・高さ（px）。null なら既定の大きさ（幅は種類ごと、高さは中身に合わせる） */
  w: number | null;
  h: number | null;
  z: number;
}

/** code の例: login_required / too_many_widgets / too_many_parts / too_many_favorites / invalid_widget / invalid_state / not_found / failed / network */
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

export const placeWidget = (token: string, widget: Widget, state: WidgetState, x: number, y: number, size?: { w: number | null; h: number | null }) =>
  call<{ widget: PlacedWidget }>(token, "POST", "/widgets", { widget, state: state ?? undefined, x, y, ...size }).then((r) => r.widget);

export const updateWidget = (
  token: string,
  id: string,
  change: { x?: number; y?: number; w?: number | null; h?: number | null; front?: boolean; state?: WidgetState; widget?: Widget },
) => call<{ widget: PlacedWidget }>(token, "PATCH", `/widgets/${id}`, change).then((r) => r.widget);

export const removeWidget = (token: string, id: string) => call<void>(token, "DELETE", `/widgets/${id}`);

/** source を target に入れて 1 枚にまとめる（target の場所に残る）。title はまとめたものの名前（target がもうまとめたものなら使わない） */
export const combineWidgets = (token: string, sourceId: string, targetId: string, title: string) =>
  call<{ widget: PlacedWidget }>(token, "POST", "/widgets/combine", { sourceId, targetId, title }).then((r) => r.widget);

/** まとめたものを 1 つずつのウィジェットに戻す */
export const splitWidget = (token: string, id: string) =>
  call<{ widgets: PlacedWidget[] }>(token, "POST", `/widgets/${id}/split`).then((r) => r.widgets);

/* ---------- お気に入り ---------- */

export interface FavoriteWidget {
  id: string;
  widget: Widget;
  /** 登録したときの中身（メモの文など） */
  state: WidgetState;
}

export const listFavorites = (token: string) =>
  call<{ favorites: FavoriteWidget[] }>(token, "GET", "/favorites").then((r) => r.favorites);

/** 同じウィジェットがもう登録してあれば、それが返る */
export const addFavorite = (token: string, widget: Widget, state: WidgetState) =>
  call<{ favorite: FavoriteWidget }>(token, "POST", "/favorites", { widget, state: state ?? undefined }).then((r) => r.favorite);

export const removeFavorite = (token: string, id: string) => call<void>(token, "DELETE", `/favorites/${id}`);
