import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { addFavorite, CanvasError, FavoriteWidget, listFavorites, removeFavorite } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { useConfirm } from "../ConfirmDialog/ConfirmDialog";

/**
 * ウィジェットのお気に入り。
 * ウィジェットの見出しの ☆（FavoriteButton）で登録し、上部バーの「お気に入り」（FavoritesMenu）から使う。
 * 同じウィジェットかどうかは、種類と設定（widget）が同じかで決める（中身の state は比べない）。
 */

/** キーの順番をそろえた JSON（server/src/canvas.js の stableJson と同じ考え方） */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const widgetKey = (widget: Widget) => stableJson(widget);

function favoriteErrorKey(err: unknown): MessageKey {
  if (err instanceof CanvasError) {
    if (err.code === "too_many_favorites") return "favorites.errorTooMany";
    if (err.code === "admin_only") return "canvas.errorAdminOnly";
    if (err.code === "network") return "common.networkError";
  }
  return "favorites.errorFailed";
}

interface Favorites {
  favorites: FavoriteWidget[];
  /** 登録してあれば、そのお気に入り */
  find: (widget: Widget) => FavoriteWidget | undefined;
  /** 登録していなければ登録し、していれば（確認画面で「外す」を選んだら）外す */
  toggle: (widget: Widget, state: WidgetState) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** 外してよいか確認する（確認画面を出す） */
  confirmRemove: (title: string) => Promise<boolean>;
  error: MessageKey | null;
}

export function useFavoritesState(token: string, onLoginRequired: () => void): Favorites {
  const [favorites, setFavorites] = useState<FavoriteWidget[]>([]);
  const [error, setError] = useState<MessageKey | null>(null);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof CanvasError && err.status === 401) return onLoginRequired();
      setError(favoriteErrorKey(err));
    },
    [onLoginRequired],
  );

  useEffect(() => {
    let cancelled = false;
    listFavorites(token).then(
      (list) => !cancelled && setFavorites(list),
      (err) => !cancelled && fail(err),
    );
    return () => {
      cancelled = true;
    };
  }, [token, fail]);

  // 知らせは少したったら消す
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(id);
  }, [error]);

  const byKey = useMemo(() => new Map(favorites.map((f) => [widgetKey(f.widget), f])), [favorites]);
  const find = useCallback((widget: Widget) => byKey.get(widgetKey(widget)), [byKey]);

  const { t } = usePreferences();
  const confirm = useConfirm();
  /** お気に入りから外してよいか確認する（☆ を押したとき・お気に入りのパネルの ×） */
  const confirmRemove = useCallback(
    (title: string) =>
      confirm({
        title: t("confirm.removeFavoriteTitle"),
        body: t("favorites.confirmRemove", { title }),
        confirmLabel: t("confirm.removeFavoriteYes"),
      }),
    [confirm, t],
  );

  const remove = useCallback(
    async (id: string) => {
      const removed = favorites.find((f) => f.id === id);
      setFavorites((prev) => prev.filter((f) => f.id !== id));
      try {
        await removeFavorite(token, id);
      } catch (err) {
        if (removed) setFavorites((prev) => [removed, ...prev]); // 外せなかったら元に戻す
        fail(err);
      }
    },
    [token, favorites, fail],
  );

  const toggle = useCallback(
    async (widget: Widget, state: WidgetState) => {
      const existing = find(widget);
      if (existing) {
        if (await confirmRemove(existing.widget.title)) await remove(existing.id);
        return;
      }
      try {
        const added = await addFavorite(token, widget, state);
        setFavorites((prev) => [added, ...prev.filter((f) => f.id !== added.id)]);
      } catch (err) {
        fail(err);
      }
    },
    [token, find, remove, fail, confirmRemove],
  );

  return { favorites, find, toggle, remove, confirmRemove, error };
}

const FavoritesContext = createContext<Favorites | null>(null);

export function FavoritesProvider({ value, children }: { value: Favorites; children: ReactNode }) {
  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites(): Favorites {
  const value = useContext(FavoritesContext);
  if (!value) throw new Error("FavoritesProvider の中で使ってください");
  return value;
}

/** ウィジェットの見出しの ☆。押すとお気に入りに登録する（もう一度押すと外す） */
export function FavoriteButton({ widget, state }: { widget: Widget; state: WidgetState }) {
  const { t } = usePreferences();
  const { find, toggle } = useFavorites();
  const [busy, setBusy] = useState(false);
  const on = find(widget) !== undefined;
  const label = on ? t("favorites.removeFrom", { title: widget.title }) : t("favorites.addTo", { title: widget.title });

  return (
    <button
      type="button"
      className={`widget__icon-btn widget__star${on ? " widget__star--on" : ""}`}
      onClick={async () => {
        setBusy(true);
        await toggle(widget, state);
        setBusy(false);
      }}
      disabled={busy}
      aria-pressed={on}
      aria-label={label}
      title={on ? t("favorites.registered") : t("favorites.register")}
    >
      <StarIcon filled={on} />
    </button>
  );
}

/** 星の形。size は上部バーとパネルの見出しでは 16（ほかのパネルのアイコンとそろえる） */
export function StarIcon({ filled, className, size = 15 }: { filled: boolean; className?: string; size?: number }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}
