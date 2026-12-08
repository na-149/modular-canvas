import { useEffect, useId, useRef, useState } from "react";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";

interface AdminWidgetsMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** キャンバスに置く。失敗したら理由の文言のキーを返す */
  onPlaceWidget: (widget: Widget, state: WidgetState) => Promise<MessageKey | null>;
}

interface Preset {
  id: string;
  titleKey: MessageKey;
  descriptionKey: MessageKey;
  widget: (title: string) => Widget;
}

/** 管理者が置けるウィジェットの一覧 */
const PRESETS: Preset[] = [
  {
    id: "logs",
    titleKey: "adminWidget.presetLogs",
    descriptionKey: "adminWidget.presetLogsNote",
    widget: (title) => ({ kind: "admin_logs", title, minLevel: "info" }),
  },
  {
    id: "logs-warn",
    titleKey: "adminWidget.presetWarnings",
    descriptionKey: "adminWidget.presetWarningsNote",
    widget: (title) => ({ kind: "admin_logs", title, minLevel: "warn" }),
  },
  {
    id: "logins",
    titleKey: "adminWidget.presetLogins",
    descriptionKey: "adminWidget.presetLoginsNote",
    widget: (title) => ({ kind: "admin_logins", title, onlyFailures: false }),
  },
  {
    id: "logins-failed",
    titleKey: "adminWidget.presetFailedLogins",
    descriptionKey: "adminWidget.presetFailedLoginsNote",
    widget: (title) => ({ kind: "admin_logins", title, onlyFailures: true }),
  },
  {
    id: "users",
    titleKey: "adminWidget.presetUsers",
    descriptionKey: "adminWidget.presetUsersNote",
    widget: (title) => ({ kind: "admin_users", title }),
  },
];

/**
 * 上部バーの「管理ウィジェット」（管理者にだけ出す）。押すと右側に一覧が開き、キャンバスに置ける。
 * 置けるかどうかはサーバーでも確かめている（管理者でなければ断られる）。
 */
export default function AdminWidgetsMenu({ open, onOpenChange, onPlaceWidget }: AdminWidgetsMenuProps) {
  const { t } = usePreferences();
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
        <ShieldIcon />
        {t("adminWidget.menu")}
      </button>

      {open && (
        <section
          ref={panelRef}
          id={panelId}
          className="ai-chat favorites"
          aria-label={t("adminWidget.menu")}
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
              <ShieldIcon />
              {t("adminWidget.menu")}
            </span>
            <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
              ×
            </button>
          </header>
          <p className="admin-menu__note">{t("adminWidget.menuNote")}</p>
          <ul className="favorites__list">
            {PRESETS.map((p) => (
              <PresetRow key={p.id} preset={p} onPlaceWidget={onPlaceWidget} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function PresetRow({ preset, onPlaceWidget }: { preset: Preset } & Pick<AdminWidgetsMenuProps, "onPlaceWidget">) {
  const { t } = usePreferences();
  const [status, setStatus] = useState<"idle" | "placing" | "placed">("idle");
  const [error, setError] = useState<MessageKey | null>(null);
  const title = t(preset.titleKey);

  useEffect(() => {
    if (status !== "placed") return;
    const id = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(id);
  }, [status]);

  const place = async () => {
    setStatus("placing");
    setError(null);
    const errorKey = await onPlaceWidget(preset.widget(title), null);
    setStatus(errorKey ? "idle" : "placed");
    setError(errorKey);
  };

  return (
    <li className="favorites__item">
      <div className="favorites__info">
        <span className="favorites__title">{title}</span>
      </div>
      <p className="admin-menu__desc">{t(preset.descriptionKey)}</p>
      {error && (
        <p className="favorites__error" role="alert">
          {t(error)}
        </p>
      )}
      <div className="favorites__actions">
        <button
          type="button"
          className="widget__btn widget__btn--primary"
          onClick={place}
          disabled={status === "placing"}
          aria-label={t("favorites.placeLabel", { title })}
        >
          {status === "placed" ? `✓ ${t("favorites.placedShort")}` : status === "placing" ? t("chat.placing") : t("chat.place")}
        </button>
      </div>
    </li>
  );
}

function ShieldIcon() {
  return (
    <svg className="ai-chat__icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M9 12l2 2 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
