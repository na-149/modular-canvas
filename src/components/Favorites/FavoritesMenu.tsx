import { useEffect, useId, useRef, useState } from "react";
import type { FavoriteWidget } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import { StarIcon, useFavorites } from "./favorites";
import "./FavoritesMenu.css";

interface FavoritesMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** キャンバスに置く。失敗したら理由の文言のキーを返す */
  onPlaceWidget: (widget: Widget, state: WidgetState) => Promise<MessageKey | null>;
}

const KIND_LABEL: Record<Widget["kind"], MessageKey> = {
  clock: "widget.kindClock",
  timer: "widget.kindTimer",
  memo: "widget.kindMemo",
  todo: "widget.kindTodo",
  counter: "widget.kindCounter",
  custom: "widget.kindCustom",
};

/**
 * 上部バーの「お気に入り」。押すと右側に一覧が開き、そこからキャンバスに置いたり、登録を外したりできる。
 * Esc・「×」・もう一度ボタンを押すと閉じる。
 */
export default function FavoritesMenu({ open, onOpenChange, onPlaceWidget }: FavoritesMenuProps) {
  const { t } = usePreferences();
  const { favorites } = useFavorites();
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  const close = () => {
    onOpenChange(false);
    buttonRef.current?.focus();
  };

  const panelId = `${uid}-panel`;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`ai-chat-toggle${open ? " ai-chat-toggle--open" : ""}`}
        onClick={() => (open ? close() : onOpenChange(true))}
        aria-expanded={open}
        aria-controls={panelId}
      >
        <span className="favorites__icon">
          <StarIcon filled={open} />
        </span>
        {t("favorites.label")}
      </button>

      {open && (
        <section
          ref={panelRef}
          id={panelId}
          className="ai-chat favorites"
          aria-label={t("favorites.label")}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
        >
          <header className="ai-chat__head">
            <span className="ai-chat__title">
              <span className="favorites__icon">
                <StarIcon filled />
              </span>
              {t("favorites.label")}
              <span className="favorites__count">{favorites.length}</span>
            </span>
            <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
              ×
            </button>
          </header>

          {favorites.length === 0 ? (
            <p className="favorites__empty">{t("favorites.empty")}</p>
          ) : (
            <ul className="favorites__list">
              {favorites.map((f) => (
                <FavoriteRow key={f.id} favorite={f} onPlaceWidget={onPlaceWidget} />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

function FavoriteRow({ favorite, onPlaceWidget }: { favorite: FavoriteWidget } & Pick<FavoritesMenuProps, "onPlaceWidget">) {
  const { t } = usePreferences();
  const { remove } = useFavorites();
  const [status, setStatus] = useState<"idle" | "placing" | "placed">("idle");
  const [error, setError] = useState<MessageKey | null>(null);
  const { widget } = favorite;

  // 「置きました」は少したったら元に戻す（同じものを何度でも置けるように）
  useEffect(() => {
    if (status !== "placed") return;
    const id = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(id);
  }, [status]);

  const place = async () => {
    setStatus("placing");
    setError(null);
    const errorKey = await onPlaceWidget(widget, favorite.state);
    setStatus(errorKey ? "idle" : "placed");
    setError(errorKey);
  };

  return (
    <li className="favorites__item">
      <div className="favorites__info">
        <span className="favorites__title">{widget.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[widget.kind])}</span>
      </div>
      {error && (
        <p className="favorites__error" role="alert">
          {t(error)}
        </p>
      )}
      <div className="favorites__actions">
        <button
          type="button"
          className="widget__btn"
          onClick={() => window.confirm(t("favorites.confirmRemove", { title: widget.title })) && remove(favorite.id)}
        >
          {t("favorites.unregister")}
        </button>
        <button
          type="button"
          className="widget__btn widget__btn--primary"
          onClick={place}
          disabled={status === "placing"}
          aria-label={t("favorites.placeLabel", { title: widget.title })}
        >
          {status === "placed" ? `✓ ${t("favorites.placedShort")}` : status === "placing" ? t("chat.placing") : t("chat.place")}
        </button>
      </div>
    </li>
  );
}
