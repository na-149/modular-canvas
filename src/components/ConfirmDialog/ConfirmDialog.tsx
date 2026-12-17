import { createContext, KeyboardEvent, ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreferences } from "../../preferences/PreferencesProvider";
import "./ConfirmDialog.css";

export interface ConfirmOptions {
  title: string;
  body: string;
  /** 決めるボタンの文字（「削除する」など） */
  confirmLabel: string;
}

interface ConfirmDialogProps extends ConfirmOptions {
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * 確認画面（ログアウト・削除など、取り消しにくい操作の前に出す）。決めるボタンを押したときだけ onConfirm を呼ぶ。
 * 「キャンセル」・Esc・外側を押すと閉じる（最初は「キャンセル」にフォーカスを置き、うっかり Enter で決めないように）。
 * Tab はダイアログの中だけを回る。
 */
export default function ConfirmDialog({ title, body, confirmLabel, onCancel, onConfirm }: ConfirmDialogProps) {
  const { t } = usePreferences();
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
      return;
    }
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

  return createPortal(
    <div
      className="confirm-dialog"
      // 外側を押したら閉じる。キャンバスやメニューなど、後ろのものには届かないようにする
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div
        ref={dialogRef}
        className="confirm-dialog__dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="confirm-dialog__title">
          {title}
        </h2>
        <p id={bodyId} className="confirm-dialog__body">
          {body}
        </p>
        <div className="confirm-dialog__actions">
          <button ref={cancelRef} type="button" className="confirm-dialog__btn" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button type="button" className="confirm-dialog__btn confirm-dialog__btn--danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

/**
 * どこからでも確認画面を出せるようにする（useConfirm）。一度に出すのは 1 つだけ。
 * 閉じたら、開く前にフォーカスがあった所へ戻す（消えていれば戻さない）。
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void; opener: Element | null }) | null>(null);

  const confirm = useCallback<Confirm>(
    (options) =>
      new Promise<boolean>((resolve) => {
        setOpen((prev) => {
          prev?.resolve(false);
          return { ...options, resolve, opener: document.activeElement };
        });
      }),
    [],
  );

  const close = (ok: boolean) => {
    if (!open) return;
    open.resolve(ok);
    setOpen(null);
    const opener = open.opener;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {open && (
        <ConfirmDialog
          title={open.title}
          body={open.body}
          confirmLabel={open.confirmLabel}
          onCancel={() => close(false)}
          onConfirm={() => close(true)}
        />
      )}
    </ConfirmContext.Provider>
  );
}

/** 確認画面を出し、決めるボタンを押したら true、キャンセルなら false を返す */
export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm は ConfirmProvider の中で使う");
  return confirm;
}

/** 削除の確認でよく使う形（「〇〇を削除しますか？」） */
export function useConfirmDelete() {
  const confirm = useConfirm();
  const { t } = usePreferences();
  return useCallback(
    (body: string, title = t("confirm.deleteTitle")) => confirm({ title, body, confirmLabel: t("confirm.deleteYes") }),
    [confirm, t],
  );
}
