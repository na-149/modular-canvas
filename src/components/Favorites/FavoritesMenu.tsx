import { useEffect, useId, useRef, useState } from "react";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import type { CanvasDropTarget, ViewportPoint } from "../AiChat/ChatWidgetItem";
import WidgetListItem from "../WidgetList/WidgetListItem";
import { StarIcon, useFavorites } from "./favorites";
import "./FavoritesMenu.css";

interface FavoritesMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** キャンバスに置く。at があればその位置（ドラッグで離した場所）。失敗したら理由の文言のキーを返す */
  onPlaceWidget: (widget: Widget, state: WidgetState, at?: ViewportPoint) => Promise<MessageKey | null>;
  canvasDrop: CanvasDropTarget;
}

/**
 * 上部バーの「お気に入り」。押すと右側に一覧が開き、そこからキャンバスに置いたり、登録を外したりできる。
 * 1 件ずつの行は履歴・管理ウィジェットと同じ（WidgetListItem）。× で登録を外す（確かめてから）。
 * Esc・「×」・もう一度ボタンを押すと閉じる。
 */
export default function FavoritesMenu({ open, onOpenChange, onPlaceWidget, canvasDrop }: FavoritesMenuProps) {
  const { t } = usePreferences();
  const { favorites, remove } = useFavorites();
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [dragging, setDragging] = useState(false);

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
        <StarIcon filled={open} className="ai-chat__icon" size={16} />
        {t("favorites.label")}
      </button>

      {open && (
        <section
          ref={panelRef}
          id={panelId}
          className={`ai-chat widget-list-panel${dragging ? " ai-chat--dragging" : ""}`}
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
              <StarIcon filled className="ai-chat__icon" size={16} />
              {t("favorites.label")}
              <span className="widget-list__count">{favorites.length}</span>
            </span>
            <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
              ×
            </button>
          </header>

          {favorites.length === 0 ? (
            <p className="widget-list__empty">{t("favorites.empty")}</p>
          ) : (
            <ul className="widget-list">
              {favorites.map((f) => (
                <WidgetListItem
                  key={f.id}
                  widget={f.widget}
                  state={f.state}
                  onRemove={() => window.confirm(t("favorites.confirmRemove", { title: f.widget.title })) && remove(f.id)}
                  removeLabel={t("favorites.unregister")}
                  removeAriaLabel={t("favorites.removeFrom", { title: f.widget.title })}
                  onPlaceWidget={onPlaceWidget}
                  canvasDrop={canvasDrop}
                  onDraggingChange={setDragging}
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
