import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CanvasError, clearHistory, HistoryWidget, listHistory, removeHistory } from "../../api/canvas";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import ChatWidgetItem, { CanvasDropTarget, ViewportPoint } from "../AiChat/ChatWidgetItem";
import { KIND_LABEL } from "../AiChat/Widgets";
import { PlaceStatus, usePlaceButton } from "../Canvas/PlaceButton";
import "./HistoryMenu.css";

interface HistoryMenuProps {
  token: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoginRequired: () => void;
  /** キャンバスに置く。at があればその位置（ドラッグで離した場所）。失敗したら理由の文言のキーを返す */
  onPlaceWidget: (widget: Widget, state: WidgetState, at?: ViewportPoint) => Promise<MessageKey | null>;
  canvasDrop: CanvasDropTarget;
}

/**
 * 上部バーの「履歴」。AI チャットで作ったウィジェットを新しい順に並べ、もう一度キャンバスに置ける。
 *   キャンバスに置く … 押した回数だけ置く
 *   見本 … 中身を見せる。見本はチャットと同じく、つかんでキャンバスまでドラッグして置ける（⚙ で設定を変えてから置くこともできる）
 *   × … 履歴から消す（「すべて消す」で全部）
 * 名前・種類・頼んだ文で絞り込める。開くたびにサーバーから読み直す（サーバーは server/src/history.js）。
 * Esc・「×」・もう一度ボタンを押すと閉じる。
 */
export default function HistoryMenu({ token, open, onOpenChange, onLoginRequired, onPlaceWidget, canvasDrop }: HistoryMenuProps) {
  const { t, language } = usePreferences();
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [history, setHistory] = useState<HistoryWidget[] | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof CanvasError && err.status === 401) return onLoginRequired();
      setError(err instanceof CanvasError && err.code === "network" ? "common.networkError" : "history.errorFailed");
    },
    [onLoginRequired],
  );

  // 開くたびに読み直す（チャットで新しく作ったものを出すため）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    listHistory(token).then(
      (list) => !cancelled && setHistory(list),
      (err) => !cancelled && fail(err),
    );
    return () => {
      cancelled = true;
    };
  }, [open, token, fail]);

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  const close = () => {
    onOpenChange(false);
    buttonRef.current?.focus();
  };

  const remove = async (item: HistoryWidget) => {
    setHistory((prev) => prev?.filter((h) => h.id !== item.id) ?? null);
    try {
      await removeHistory(token, item.id);
    } catch (err) {
      // 消せなかったら元に戻す
      setHistory((prev) => (prev ? [...prev, item].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : prev));
      fail(err);
    }
  };

  const removeAll = async () => {
    if (!history?.length || !window.confirm(t("history.confirmClear", { count: history.length }))) return;
    const before = history;
    setHistory([]);
    try {
      await clearHistory(token);
    } catch (err) {
      setHistory(before);
      fail(err);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!history || !q) return history ?? [];
    return history.filter((h) => [h.widget.title, h.prompt, t(KIND_LABEL[h.widget.kind])].some((s) => s.toLowerCase().includes(q)));
  }, [history, query, t]);

  // 日ごとに分ける（今日・昨日・それより前は日付）
  const groups = useMemo(() => {
    const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const dateFormat = new Intl.DateTimeFormat(language, { year: "numeric", month: "long", day: "numeric", weekday: "short" });
    const result: { label: string; items: HistoryWidget[] }[] = [];
    for (const item of filtered) {
      const d = new Date(item.createdAt);
      const label =
        dayKey(d) === dayKey(today) ? t("history.today") : dayKey(d) === dayKey(yesterday) ? t("history.yesterday") : dateFormat.format(d);
      if (result.at(-1)?.label === label) result.at(-1)!.items.push(item);
      else result.push({ label, items: [item] });
    }
    return result;
  }, [filtered, language, t]);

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
        <HistoryIcon />
        {t("history.label")}
      </button>

      {open && (
        <section
          ref={panelRef}
          id={panelId}
          className={`ai-chat history${dragging ? " ai-chat--dragging" : ""}`}
          aria-label={t("history.label")}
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
              <HistoryIcon />
              {t("history.label")}
              {history && <span className="history__count">{history.length}</span>}
            </span>
            {!!history?.length && (
              <button type="button" className="history__clear" onClick={removeAll}>
                {t("history.clear")}
              </button>
            )}
            <button type="button" className="ai-chat__head-btn ai-chat__close" onClick={close} aria-label={t("common.close")}>
              ×
            </button>
          </header>

          {!!history?.length && (
            <div className="history__search">
              <input
                type="search"
                aria-label={t("history.search")}
                className="widget__input"
                placeholder={t("history.search")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}

          {error && (
            <p className="history__error" role="alert">
              {t(error)}
            </p>
          )}

          {history === null ? (
            !error && <p className="history__empty">{t("history.loading")}</p>
          ) : history.length === 0 ? (
            <p className="history__empty">{t("history.empty")}</p>
          ) : filtered.length === 0 ? (
            <p className="history__empty">{t("history.noMatch")}</p>
          ) : (
            <div className="history__list">
              {groups.map((g) => (
                <section key={g.label} className="history__group" aria-label={g.label}>
                  <h3 className="history__day">{g.label}</h3>
                  <ul className="history__items">
                    {g.items.map((item) => (
                      <HistoryRow
                        key={item.id}
                        item={item}
                        onRemove={() => remove(item)}
                        onPlaceWidget={onPlaceWidget}
                        canvasDrop={canvasDrop}
                        onDraggingChange={setDragging}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

interface HistoryRowProps extends Pick<HistoryMenuProps, "onPlaceWidget" | "canvasDrop"> {
  item: HistoryWidget;
  onRemove: () => void;
  onDraggingChange: (dragging: boolean) => void;
}

function HistoryRow({ item, onRemove, onPlaceWidget, canvasDrop, onDraggingChange }: HistoryRowProps) {
  const { t, language } = usePreferences();
  /** 見本で設定を変えたら、置くときもその設定にする（履歴そのものは変えない） */
  const [widget, setWidget] = useState(item.widget);
  const [showPreview, setShowPreview] = useState(false);
  const { place, placed, pending, error } = usePlaceButton(() => onPlaceWidget(widget, null));
  const previewId = useId();
  const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" }).format(new Date(item.createdAt));

  return (
    <li className="history__item">
      <div className="history__info">
        <span className="history__title">{widget.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[widget.kind])}</span>
        <time className="history__time" dateTime={item.createdAt}>
          {time}
        </time>
        <button
          type="button"
          className="widget__icon-btn"
          onClick={onRemove}
          aria-label={t("history.removeLabel", { title: widget.title })}
          title={t("history.remove")}
        >
          ×
        </button>
      </div>
      {item.prompt && <p className="history__prompt">{t("history.prompt", { prompt: item.prompt })}</p>}

      <div className="history__actions">
        <button type="button" className="widget__btn" onClick={() => setShowPreview((v) => !v)} aria-expanded={showPreview} aria-controls={previewId}>
          {t(showPreview ? "history.hidePreview" : "history.showPreview")}
        </button>
        {/* 見本を開いているときは、見本の下の「キャンバスに置く」を使う（見本はドラッグでも置ける） */}
        {!showPreview && (
          <>
            <PlaceStatus placed={placed} pending={pending} />
            <button
              type="button"
              className="widget__btn widget__btn--primary"
              onClick={() => place()}
              aria-label={t("favorites.placeLabel", { title: widget.title })}
            >
              {t("chat.place")}
            </button>
          </>
        )}
      </div>
      {showPreview ? (
        <div id={previewId} className="history__preview">
          <ChatWidgetItem
            widget={widget}
            state={null}
            onWidgetChange={setWidget}
            onPlaceWidget={onPlaceWidget}
            canvasDrop={canvasDrop}
            onDraggingChange={onDraggingChange}
          />
        </div>
      ) : (
        error && (
          <p className="history__error" role="alert">
            {t(error)}
          </p>
        )
      )}
    </li>
  );
}

/** 時計に戻る矢印（履歴） */
function HistoryIcon() {
  return (
    <svg className="history__icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
