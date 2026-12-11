import { useCallback, useEffect, useState } from "react";
import { CanvasError, createSheet, deleteSheet, listSheets, renameSheet, Sheet } from "../../api/canvas";
import type { MessageKey } from "../../i18n/messages";

/** 最後に開いていたシート（次に開いたときもそのシートから始める） */
const ACTIVE_KEY = "mc.activeSheet";

export function sheetErrorKey(err: unknown): MessageKey {
  if (err instanceof CanvasError) {
    if (err.code === "too_many_sheets") return "sheet.errorTooMany";
    if (err.code === "last_sheet") return "sheet.errorLast";
    if (err.code === "network") return "common.networkError";
  }
  return "canvas.errorFailed";
}

/**
 * キャンバスのシート（Excel のシートのように、画面の下のタブで切り替える）。
 * 読み込み・切り替え・足す・名前を変える・消す。
 * newName(n) は n 枚目のシートの名前（「シート3」など。画面の言語に合わせる）
 */
export function useSheets(token: string, onLoginRequired: () => void, newName: (n: number) => string) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof CanvasError && err.status === 401) return onLoginRequired();
      setError(sheetErrorKey(err));
    },
    [onLoginRequired],
  );

  useEffect(() => {
    let cancelled = false;
    listSheets(token, newName(1)).then(
      (list) => {
        if (cancelled) return;
        setSheets(list);
        const saved = localStorage.getItem(ACTIVE_KEY);
        setActiveId(list.some((s) => s.id === saved) ? saved : (list[0]?.id ?? null));
      },
      (err) => !cancelled && fail(err),
    );
    return () => {
      cancelled = true;
    };
    // 名前の付け方（言語）が変わっても読み直さない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, fail]);

  // 知らせは少したったら消す
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(id);
  }, [error]);

  const select = useCallback((id: string) => {
    setActiveId(id);
    localStorage.setItem(ACTIVE_KEY, id);
  }, []);

  /** 右端にシートを足して、そのシートを開く。名前は、まだ使っていない「シート N」 */
  const add = useCallback(async () => {
    const names = new Set(sheets.map((s) => s.name));
    let n = sheets.length + 1;
    while (names.has(newName(n))) n++;
    try {
      const sheet = await createSheet(token, newName(n));
      setSheets((prev) => [...prev, sheet]);
      select(sheet.id);
    } catch (err) {
      fail(err);
    }
  }, [sheets, newName, token, select, fail]);

  const rename = useCallback(
    async (id: string, name: string) => {
      const trimmed = name.trim();
      const before = sheets.find((s) => s.id === id);
      if (!trimmed || !before || before.name === trimmed) return;
      setSheets((prev) => prev.map((s) => (s.id === id ? { ...s, name: trimmed } : s)));
      try {
        const saved = await renameSheet(token, id, trimmed);
        setSheets((prev) => prev.map((s) => (s.id === id ? saved : s)));
      } catch (err) {
        setSheets((prev) => prev.map((s) => (s.id === id ? before : s)));
        fail(err);
      }
    },
    [sheets, token, fail],
  );

  /** シートを消す（中のウィジェットも消える）。開いていたシートなら、隣のシートを開く */
  const remove = useCallback(
    async (id: string) => {
      const index = sheets.findIndex((s) => s.id === id);
      if (index < 0 || sheets.length <= 1) return;
      try {
        await deleteSheet(token, id);
        const rest = sheets.filter((s) => s.id !== id);
        setSheets(rest);
        if (activeId === id) select(rest[Math.min(index, rest.length - 1)].id);
      } catch (err) {
        fail(err);
      }
    },
    [sheets, activeId, token, select, fail],
  );

  return { sheets, activeId, error, select, add, rename, remove };
}
