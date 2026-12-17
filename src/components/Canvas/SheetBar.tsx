import { FormEvent, useEffect, useRef, useState } from "react";
import type { Sheet } from "../../api/canvas";
import { usePreferences } from "../../preferences/PreferencesProvider";

interface SheetBarProps {
  sheets: Sheet[];
  activeId: string | null;
  /** ウィジェットをドラッグしていて、このタブの上にある（離すとこのシートへ移る） */
  dropTargetId: string | null;
  /** 開いているシートのウィジェットの数（消すときの確認に出す） */
  activeCount: number;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  /** 見る場所を原点（最初の場所）に戻す */
  onHome: () => void;
  /** キャンバスの編集モード（右端のボタンで切り替える） */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}

/** 名前の長さ（server/src/canvas.js の MAX_SHEET_NAME と合わせる） */
const MAX_NAME = 40;

/**
 * 画面の下のシートのタブ（Excel のシートのように、キャンバスを何枚も持てる）。
 *   タブを押す … そのシートを開く
 *   ＋ … シートを足す
 *   タブをダブルクリック … 名前を変える
 *   開いているタブの ⋯（または右クリック） … 名前の変更・削除
 *   右端の「編集」 … キャンバスの編集モード（ウィジェットの位置・大きさ・設定を変える）を切り替える
 * ウィジェットをタブの上までドラッグして離すと、そのシートへ移る（Canvas.tsx）。
 */
export default function SheetBar({ sheets, activeId, dropTargetId, activeCount, onSelect, onAdd, onRename, onRemove, onHome, editing, onEditingChange }: SheetBarProps) {
  const { t } = usePreferences();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  /** 開いているメニュー（どのシートの、画面のどこに出すか） */
  const [menu, setMenu] = useState<{ id: string; left: number; bottom: number; confirming: boolean } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // メニューの外を押す・Esc で閉じる
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const startRename = (sheet: Sheet) => {
    setMenu(null);
    setEditingId(sheet.id);
    setDraft(sheet.name);
  };
  const finishRename = (e?: FormEvent) => {
    e?.preventDefault();
    if (editingId) onRename(editingId, draft.slice(0, MAX_NAME));
    setEditingId(null);
  };
  const openMenu = (id: string, anchor: HTMLElement) => {
    const r = anchor.getBoundingClientRect();
    setMenu({ id, left: r.left, bottom: window.innerHeight - r.top + 6, confirming: false });
  };

  const menuSheet = menu && sheets.find((s) => s.id === menu.id);

  return (
    <nav className="sheets" aria-label={t("sheet.bar")}>
      <div className="sheets__tabs" role="tablist">
        {sheets.map((sheet) => {
          const active = sheet.id === activeId;
          if (editingId === sheet.id) {
            return (
              <form key={sheet.id} className="sheets__rename" onSubmit={finishRename}>
                <input
                  className="sheets__rename-input"
                  value={draft}
                  maxLength={MAX_NAME}
                  autoFocus
                  aria-label={t("sheet.renameLabel")}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => finishRename()}
                  onKeyDown={(e) => e.key === "Escape" && setEditingId(null)}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </form>
            );
          }
          return (
            <div
              key={sheet.id}
              className={
                "sheets__tab" + (active ? " sheets__tab--active" : "") + (dropTargetId === sheet.id ? " sheets__tab--drop" : "")
              }
              data-sheet-id={sheet.id}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="sheets__tab-btn"
                title={dropTargetId === sheet.id ? t("sheet.dropHere", { name: sheet.name }) : t("sheet.tabHint")}
                onClick={() => onSelect(sheet.id)}
                onDoubleClick={() => startRename(sheet)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(sheet.id, e.currentTarget);
                }}
              >
                {sheet.name}
              </button>
              {active && (
                <button
                  type="button"
                  className="sheets__more"
                  aria-label={t("sheet.menu", { name: sheet.name })}
                  aria-haspopup="menu"
                  onClick={(e) => (menu?.id === sheet.id ? setMenu(null) : openMenu(sheet.id, e.currentTarget.parentElement!))}
                >
                  ⋯
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="sheets__add" onClick={onAdd} aria-label={t("sheet.add")} title={t("sheet.add")}>
        ＋
      </button>
      <span className="sheets__spacer" />
      <button type="button" className="sheets__home" onClick={onHome} title={t("canvas.homeHint")}>
        {t("canvas.home")}
      </button>
      <button
        type="button"
        className={`sheets__edit${editing ? " sheets__edit--on" : ""}`}
        aria-pressed={editing}
        onClick={() => onEditingChange(!editing)}
        title={t("canvas.editHint")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        {t(editing ? "canvas.editDone" : "canvas.editMode")}
      </button>

      {menu && menuSheet && (
        <div ref={menuRef} className="sheets__menu" role="menu" style={{ left: menu.left, bottom: menu.bottom }}>
          {menu.confirming ? (
            <>
              <p className="sheets__menu-note">
                {t(menu.id !== activeId ? "sheet.deleteConfirm" : activeCount > 0 ? "sheet.deleteConfirmCount" : "sheet.deleteConfirmEmpty", {
                  name: menuSheet.name,
                  count: activeCount,
                })}
              </p>
              <button
                type="button"
                role="menuitem"
                className="sheets__menu-item sheets__menu-item--danger"
                onClick={() => {
                  setMenu(null);
                  onRemove(menuSheet.id);
                }}
              >
                {t("sheet.deleteYes")}
              </button>
              <button type="button" role="menuitem" className="sheets__menu-item" onClick={() => setMenu(null)}>
                {t("common.cancel")}
              </button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" className="sheets__menu-item" onClick={() => startRename(menuSheet)}>
                {t("sheet.rename")}
              </button>
              <button
                type="button"
                role="menuitem"
                className="sheets__menu-item sheets__menu-item--danger"
                disabled={sheets.length <= 1}
                title={sheets.length <= 1 ? t("sheet.errorLast") : undefined}
                onClick={() => setMenu({ ...menu, confirming: true })}
              >
                {t("sheet.delete")}
              </button>
            </>
          )}
        </div>
      )}
    </nav>
  );
}
