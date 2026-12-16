/**
 * キャンバスに置いたウィジェットの API（server/src/canvas.js）。
 */
import type { Widget, WidgetState } from "./chat";

export interface PlacedWidget {
  id: string;
  /** 置かれているシート */
  sheetId: string;
  widget: Widget;
  state: WidgetState;
  /** シートの原点からの位置（px。果てのないキャンバスなので、マイナスにもなる） */
  x: number;
  y: number;
  /** ふちをドラッグして変えた幅・高さ（px）。null なら既定の大きさ（幅は種類ごと、高さは中身に合わせる） */
  w: number | null;
  h: number | null;
  z: number;
}

/** キャンバスのシート（画面の下のタブ） */
export interface Sheet {
  id: string;
  name: string;
}

/** code の例: login_required / too_many_widgets / too_many_sheets / last_sheet / sheet_not_found / too_many_parts / too_many_favorites / invalid_widget / invalid_state / not_found / failed / network */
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

/* ---------- シート ---------- */

/** 自分のシート（タブの並び順）。1 枚もなければ defaultName で 1 枚作られる */
export const listSheets = (token: string, defaultName: string) =>
  call<{ sheets: Sheet[] }>(token, "GET", `/sheets?defaultName=${encodeURIComponent(defaultName)}`).then((r) => r.sheets);

export const createSheet = (token: string, name: string) => call<{ sheet: Sheet }>(token, "POST", "/sheets", { name }).then((r) => r.sheet);

export const renameSheet = (token: string, id: string, name: string) =>
  call<{ sheet: Sheet }>(token, "PATCH", `/sheets/${id}`, { name }).then((r) => r.sheet);

/** シートを消す（中のウィジェットも消える） */
export const deleteSheet = (token: string, id: string) => call<void>(token, "DELETE", `/sheets/${id}`);

/* ---------- ウィジェット ---------- */

export const listWidgets = (token: string, sheetId: string) =>
  call<{ widgets: PlacedWidget[] }>(token, "GET", `/widgets?sheet=${encodeURIComponent(sheetId)}`).then((r) => r.widgets);

export const placeWidget = (
  token: string,
  sheetId: string,
  widget: Widget,
  state: WidgetState,
  x: number,
  y: number,
  size?: { w: number | null; h: number | null },
) => call<{ widget: PlacedWidget }>(token, "POST", "/widgets", { sheetId, widget, state: state ?? undefined, x, y, ...size }).then((r) => r.widget);

export const updateWidget = (
  token: string,
  id: string,
  change: { x?: number; y?: number; w?: number | null; h?: number | null; front?: boolean; state?: WidgetState; widget?: Widget; sheetId?: string },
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

/** AI チャットで作ったウィジェットの履歴（server/src/history.js） */
export interface HistoryWidget {
  id: string;
  widget: Widget;
  /** そのとき頼んだ文（先頭だけ） */
  prompt: string;
  /** 作った（最後に作り直した）時刻（ISO 8601） */
  createdAt: string;
}

/** 履歴（新しい順） */
export const listHistory = (token: string) => call<{ history: HistoryWidget[] }>(token, "GET", "/history").then((r) => r.history);

/** 履歴から 1 件消す */
export const removeHistory = (token: string, id: string) => call<void>(token, "DELETE", `/history/${id}`);

/** 履歴をすべて消す */
export const clearHistory = (token: string) => call<void>(token, "DELETE", "/history");
