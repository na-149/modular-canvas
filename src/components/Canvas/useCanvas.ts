import { useCallback, useEffect, useRef, useState } from "react";
import { CanvasError, combineWidgets, listWidgets, PlacedWidget, placeWidget, removeWidget, splitWidget, updateWidget } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";

/** 中身（メモの文など）を打っているあいだは保存せず、手が止まってから保存するまでの時間 */
const SAVE_STATE_DELAY_MS = 600;
/** 新しく置くウィジェットを、前のものから少しずつずらす幅 */
const CASCADE_STEP = 28;
const CASCADE_COUNT = 10;
const FIRST_OFFSET = 32;
/** 削除したあと「元に戻す」を出しておく時間 */
const UNDO_MS = 6000;

/** キャンバスのどこを見ているか（画面の左上に来る、シートの原点からの位置）。シートごとに覚えておく */
export interface CanvasView {
  x: number;
  y: number;
}
const viewKey = (sheetId: string) => `mc.canvasView.${sheetId}`;
function loadView(sheetId: string | null): CanvasView {
  if (!sheetId) return { x: 0, y: 0 };
  try {
    const v = JSON.parse(localStorage.getItem(viewKey(sheetId)) ?? "null");
    if (Number.isFinite(v?.x) && Number.isFinite(v?.y)) return { x: v.x, y: v.y };
  } catch {
    /* 読めなければ原点から */
  }
  return { x: 0, y: 0 };
}

export function canvasErrorKey(err: unknown): MessageKey {
  if (err instanceof CanvasError) {
    if (err.code === "too_many_widgets") return "canvas.errorTooMany";
    if (err.code === "admin_only") return "canvas.errorAdminOnly";
    if (err.code === "too_many_parts") return "canvas.errorTooManyParts";
    if (err.code === "network") return "common.networkError";
  }
  return "canvas.errorFailed";
}

/**
 * 開いているシートに置いたウィジェットを読み込み、置く・動かす・中身や設定を保存する・取り除く・別のシートへ移す。
 * 画面はすぐに変え、サーバーへの保存は後ろで行う（失敗したら知らせる）。
 * キャンバスには果てがなく、view（いま見ている場所）を動かして見渡す。
 */
export function useCanvas(token: string, sheetId: string | null, onLoginRequired: () => void) {
  const [widgets, setWidgets] = useState<PlacedWidget[]>([]);
  const [view, setViewState] = useState<CanvasView>(() => loadView(sheetId));
  const viewRef = useRef(view);
  const sheetRef = useRef(sheetId);
  useEffect(() => {
    sheetRef.current = sheetId;
  }, [sheetId]);
  const [error, setError] = useState<MessageKey | null>(null);
  /** キャンバスの要素（新しく置くときに、いま見えている場所の左上を基準にする） */
  const canvasRef = useRef<HTMLElement>(null);
  /** 次に置く位置の番号（続けて置いても重ならないように、押した時点で数える） */
  const nextSlot = useRef(0);
  const pendingStates = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; state: WidgetState }>());
  /** 最後に削除したウィジェット（「元に戻す」で置き直す） */
  const [removed, setRemoved] = useState<PlacedWidget | null>(null);
  const widgetsRef = useRef(widgets);
  useEffect(() => {
    widgetsRef.current = widgets;
  }, [widgets]);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof CanvasError && err.status === 401) return onLoginRequired();
      setError(canvasErrorKey(err));
    },
    [onLoginRequired],
  );

  // シートを切り替えたら、そのシートのウィジェットと、前に見ていた場所を読み込む
  useEffect(() => {
    const v = loadView(sheetId);
    viewRef.current = v;
    setViewState(v);
    setWidgets([]);
    if (!sheetId) return;
    let cancelled = false;
    listWidgets(token, sheetId).then(
      (list) => {
        if (cancelled) return;
        setWidgets(list);
        nextSlot.current = list.length;
      },
      (err) => !cancelled && fail(err),
    );
    return () => {
      cancelled = true;
    };
  }, [token, sheetId, fail]);

  /** 見ている場所を変える（キャンバスの何もない所をドラッグ・ホイール） */
  const setView = useCallback((v: CanvasView) => {
    const next = { x: Math.round(v.x), y: Math.round(v.y) };
    viewRef.current = next;
    setViewState(next);
    if (sheetRef.current) localStorage.setItem(viewKey(sheetRef.current), JSON.stringify(next));
  }, []);

  // 知らせは少したったら消す
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(id);
  }, [error]);

  /** 保存を待っている中身を、すぐに保存する */
  const flushState = useCallback(
    (id: string) => {
      const pending = pendingStates.current.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingStates.current.delete(id);
      updateWidget(token, id, { state: pending.state }).catch(fail);
    },
    [token, fail],
  );

  /** 保存を待っている中身があれば、保存し終わるまで待つ（まとめる・分けるの前に。サーバーの中身を使うので） */
  const saveStateNow = useCallback(
    async (id: string) => {
      const pending = pendingStates.current.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingStates.current.delete(id);
      await updateWidget(token, id, { state: pending.state });
    },
    [token],
  );

  // 画面を離れるときは、保存を待っている中身を送ってしまう
  useEffect(() => {
    const pending = pendingStates.current;
    return () => [...pending.keys()].forEach(flushState);
  }, [flushState]);

  /**
   * ウィジェットをキャンバスに置く。失敗したら理由の文言のキーを返す。
   * at（画面の左上からの位置）があれば、そこに置く（AI チャットからドラッグして離した場所）。
   * なければ、いま見えている場所の左上から少しずつずらして置く。
   */
  const place = useCallback(
    async (widget: Widget, state: WidgetState, at?: { left: number; top: number }): Promise<MessageKey | null> => {
      const el = canvasRef.current;
      const sheet = sheetRef.current;
      if (!sheet) return "canvas.errorFailed";
      let x: number;
      let y: number;
      if (at && el) {
        const p = toCanvasPoint(el, viewRef.current, at.left, at.top);
        x = p.x;
        y = p.y;
      } else {
        const offset = FIRST_OFFSET + CASCADE_STEP * (nextSlot.current++ % CASCADE_COUNT);
        x = viewRef.current.x + offset;
        y = viewRef.current.y + offset;
      }
      try {
        const placed = await placeWidget(token, sheet, widget, state, x, y);
        if (placed.sheetId !== sheetRef.current) return null; // 置いているあいだに別のシートに切り替えた
        setWidgets((prev) => [...prev, placed]);
        return null;
      } catch (err) {
        if (err instanceof CanvasError && err.status === 401) {
          onLoginRequired();
          return null;
        }
        return canvasErrorKey(err);
      }
    },
    [token, onLoginRequired],
  );

  /** 一番手前に出す（画面だけ。保存は move と一緒に行う） */
  const bringToFront = useCallback((id: string) => {
    setWidgets((prev) => {
      const maxZ = Math.max(0, ...prev.map((w) => w.z));
      const target = prev.find((w) => w.id === id);
      if (!target || (target.z === maxZ && prev.filter((w) => w.z === maxZ).length === 1)) return prev;
      return prev.map((w) => (w.id === id ? { ...w, z: maxZ + 1 } : w));
    });
  }, []);

  const move = useCallback(
    (id: string, x: number, y: number) => {
      x = Math.round(x);
      y = Math.round(y);
      setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, x, y } : w)));
      updateWidget(token, id, { x, y, front: true }).catch(fail);
    },
    [token, fail],
  );

  /** 大きさを変える（左・上のふちのときは位置も）。w・h が null なら既定の大きさに戻す */
  const resize = useCallback(
    (id: string, change: { x?: number; y?: number; w?: number | null; h?: number | null }) => {
      setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, ...change } : w)));
      updateWidget(token, id, { ...change, front: true }).catch(fail);
    },
    [token, fail],
  );

  const changeState = useCallback(
    (id: string, state: WidgetState) => {
      setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, state } : w)));
      const pending = pendingStates.current.get(id);
      if (pending) clearTimeout(pending.timer);
      const timer = setTimeout(() => flushState(id), SAVE_STATE_DELAY_MS);
      pendingStates.current.set(id, { timer, state });
    },
    [flushState],
  );

  /** 設定（⚙）を変える。画面はすぐ変え、保存できなかったら元に戻す */
  const changeWidget = useCallback(
    (id: string, widget: Widget) => {
      let before: Widget | undefined;
      setWidgets((prev) =>
        prev.map((w) => {
          if (w.id !== id) return w;
          before = w.widget;
          return { ...w, widget };
        }),
      );
      updateWidget(token, id, { widget }).then(
        // サーバーで直した値（タイトルの長さなど）に合わせる
        (saved) => setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, widget: saved.widget } : w))),
        (err) => {
          if (before) setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, widget: before! } : w)));
          fail(err);
        },
      );
    },
    [token, fail],
  );

  /**
   * source を target に重ねて 1 枚にまとめる（target の場所に残る）。
   * source は画面からすぐに消し、まとめられなかったら元に戻す。
   */
  const combine = useCallback(
    async (sourceId: string, targetId: string, title: string) => {
      const source = widgetsRef.current.find((w) => w.id === sourceId);
      if (!source || !widgetsRef.current.some((w) => w.id === targetId)) return;
      setWidgets((prev) => prev.filter((w) => w.id !== sourceId));
      try {
        await Promise.all([saveStateNow(sourceId), saveStateNow(targetId)]);
        const combined = await combineWidgets(token, sourceId, targetId, title);
        setWidgets((prev) => prev.map((w) => (w.id === targetId ? combined : w)));
      } catch (err) {
        setWidgets((prev) => (prev.some((w) => w.id === sourceId) ? prev : [...prev, source]));
        fail(err);
      }
    },
    [token, fail, saveStateNow],
  );

  /** まとめたものを 1 つずつに戻す（1 つ目はまとめていた場所、残りはその右に並べる） */
  const split = useCallback(
    async (id: string) => {
      try {
        await saveStateNow(id);
        const parts = await splitWidget(token, id);
        setWidgets((prev) => [...prev.filter((w) => w.id !== id), ...parts]);
      } catch (err) {
        fail(err);
      }
    },
    [token, fail, saveStateNow],
  );

  /** 別のシートへ移す（このシートからはすぐに消し、移せなかったら元に戻す） */
  const moveToSheet = useCallback(
    async (id: string, targetSheetId: string) => {
      const target = widgetsRef.current.find((w) => w.id === id);
      if (!target || target.sheetId === targetSheetId) return;
      setWidgets((prev) => prev.filter((w) => w.id !== id));
      try {
        await saveStateNow(id);
        await updateWidget(token, id, { sheetId: targetSheetId });
      } catch (err) {
        if (sheetRef.current === target.sheetId) setWidgets((prev) => (prev.some((w) => w.id === id) ? prev : [...prev, target]));
        fail(err);
      }
    },
    [token, fail, saveStateNow],
  );

  /** 削除する（確かめずにすぐ消し、少しのあいだ「元に戻す」を出す） */
  const remove = useCallback(
    (id: string) => {
      const target = widgetsRef.current.find((w) => w.id === id);
      if (!target) return;
      const pending = pendingStates.current.get(id);
      if (pending) clearTimeout(pending.timer);
      pendingStates.current.delete(id);

      setWidgets((prev) => prev.filter((w) => w.id !== id));
      setRemoved(target); // 保存前のメモの文なども含めた、消す直前の中身
      removeWidget(token, id).catch((err) => {
        // 消せなかったら元に戻す
        setWidgets((prev) => [...prev, target]);
        setRemoved((r) => (r?.id === id ? null : r));
        fail(err);
      });
    },
    [token, fail],
  );

  // 「元に戻す」は少したったら消す
  useEffect(() => {
    if (!removed) return;
    const id = setTimeout(() => setRemoved(null), UNDO_MS);
    return () => clearTimeout(id);
  }, [removed]);

  /** 最後に削除したものを、同じ場所・同じ中身で置き直す */
  const undoRemove = useCallback(async () => {
    const target = removed;
    if (!target) return;
    setRemoved(null);
    try {
      const placed = await placeWidget(token, target.sheetId, target.widget, target.state, target.x, target.y, { w: target.w, h: target.h });
      if (placed.sheetId === sheetRef.current) setWidgets((prev) => [...prev, placed]);
    } catch (err) {
      fail(err);
    }
  }, [removed, token, fail]);

  const dismissUndo = useCallback(() => setRemoved(null), []);

  /** その点（画面の左上から）がキャンバスの上か。上に重なったパネルやバーの上なら false */
  const isCanvasPoint = useCallback((clientX: number, clientY: number) => {
    const hit = document.elementFromPoint(clientX, clientY);
    return !!hit && !!canvasRef.current?.contains(hit);
  }, []);

  return {
    widgets,
    error,
    canvasRef,
    view,
    setView,
    moveToSheet,
    place,
    isCanvasPoint,
    bringToFront,
    move,
    resize,
    changeState,
    changeWidget,
    combine,
    split,
    remove,
    removed,
    undoRemove,
    dismissUndo,
  };
}

/** 画面の点（左上から）を、シートの原点からの位置に直す */
export function toCanvasPoint(canvas: HTMLElement, view: CanvasView, clientX: number, clientY: number): CanvasView {
  const r = canvas.getBoundingClientRect();
  return { x: Math.round(clientX - r.left - canvas.clientLeft + view.x), y: Math.round(clientY - r.top - canvas.clientTop + view.y) };
}
