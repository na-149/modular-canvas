import { KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SessionUser } from "../../api/auth";
import { usePreferences } from "../../preferences/PreferencesProvider";
import "./AccountMenu.css";

interface AccountMenuProps {
  user: SessionUser;
  /** 「アカウント設定」を押したとき（設定パネルのアカウントのタブを開く） */
  onOpenSettings: () => void;
  /** ログアウトの確認で「ログアウトする」を押したとき */
  onLogout: () => void;
}

/**
 * 上部バーのアイコン（名前の頭文字）。押すとメニューが開き、アカウントの情報を見たり、ログアウトしたりできる。
 *   ・名前・ユーザー名・メールアドレス・管理者かどうか
 *   ・アカウント設定（設定パネルのアカウントのタブを開く。変更は本人確認してから）
 *   ・ログアウト（押すと確認の画面を出し、「ログアウトする」を押したときだけログアウトする）
 */
export default function AccountMenu({ user, onOpenSettings, onLogout }: AccountMenuProps) {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const initial = user.name.slice(0, 1).toUpperCase();

  // メニューの外を押す・Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // 開いたら最初の項目にフォーカス（キーボードでもすぐ選べるように）
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
  }, [open]);

  /** 上下の矢印キーで項目を移る */
  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  };

  return (
    <div className="account">
      <button
        ref={buttonRef}
        type="button"
        className={`account__trigger${open ? " account__trigger--open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("account.menu", { name: user.name })}
        title={t("account.menu", { name: user.name })}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="account__avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="account__name">{user.name}</span>
        <svg className="account__chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div ref={menuRef} id={menuId} className="account__menu" role="menu" aria-label={t("account.menu", { name: user.name })} onKeyDown={onMenuKeyDown}>
          <div className="account__profile">
            <span className="account__avatar account__avatar--large" aria-hidden="true">
              {initial}
            </span>
            <div className="account__who">
              <p className="account__profile-name">
                {user.name}
                {user.role === "admin" && <span className="account__badge">{t("account.admin")}</span>}
              </p>
              {user.username && <p className="account__detail">@{user.username}</p>}
              <p className="account__detail">{user.email}</p>
            </div>
          </div>
          <div className="account__items">
            <button
              type="button"
              role="menuitem"
              className="account__item"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
            >
              {t("account.settings")}
            </button>
            <button
              type="button"
              role="menuitem"
              className="account__item account__item--logout"
              onClick={() => {
                setOpen(false);
                setConfirming(true);
              }}
            >
              {t("common.logout")}
            </button>
          </div>
        </div>
      )}

      {confirming &&
        createPortal(
          <LogoutConfirm
            onCancel={() => {
              setConfirming(false);
              buttonRef.current?.focus();
            }}
            onConfirm={onLogout}
          />,
          document.body,
        )}
    </div>
  );
}

/**
 * ログアウトの確認画面。「ログアウトする」を押したときだけログアウトする。
 * 「キャンセル」・Esc・外側を押すと閉じる（最初は「キャンセル」にフォーカスを置き、うっかり Enter でログアウトしないように）。
 */
export function LogoutConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const { t } = usePreferences();
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
      return;
    }
    // Tab でダイアログの外へ出ないようにする
    if (e.key !== "Tab") return;
    const buttons = [...(dialogRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  return (
    <div className="logout-confirm" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        ref={dialogRef}
        className="logout-confirm__dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="logout-confirm__title">
          {t("account.logoutTitle")}
        </h2>
        <p id={bodyId} className="logout-confirm__body">
          {t("account.logoutBody")}
        </p>
        <div className="logout-confirm__actions">
          <button ref={cancelRef} type="button" className="logout-confirm__btn" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button type="button" className="logout-confirm__btn logout-confirm__btn--primary" onClick={onConfirm}>
            {t("account.logoutYes")}
          </button>
        </div>
      </div>
    </div>
  );
}
