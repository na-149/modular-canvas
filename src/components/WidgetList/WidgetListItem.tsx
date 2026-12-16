import { ReactNode, useId, useState } from "react";
import type { Widget, WidgetState } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import ChatWidgetItem, { CanvasDropTarget, ViewportPoint } from "../AiChat/ChatWidgetItem";
import { KIND_LABEL } from "../AiChat/Widgets";
import { PlaceStatus, usePlaceButton } from "../Canvas/PlaceButton";
import "./WidgetList.css";

/**
 * 上部バーのパネル（履歴・お気に入り・管理ウィジェット）に並べる、ウィジェット 1 つ分の行。
 * どのパネルでも同じ並びにする:
 *   1 行目 … 名前・種類・補足（作った時刻など）・×（消せるときだけ）
 *   2 行目 … 説明（頼んだ文・ウィジェットの説明など。2 行まで）
 *   3 行目 … 「見本を見る」（左）と「キャンバスに置く」（右）
 * 見本はチャットの中と同じ（ChatWidgetItem）。つかんでキャンバスまでドラッグして置け、⚙ で設定を変えてから置ける。
 * 見本で変えた設定はこの行で置くときだけに使い、元（履歴・お気に入り）は変えない。
 */
export interface WidgetListItemProps {
  widget: Widget;
  /** 置くときの中身（お気に入りは登録したときの中身） */
  state: WidgetState;
  /** 名前の右に出す補足（作った時刻など） */
  meta?: ReactNode;
  description?: string;
  /** × で一覧から消す。渡さなければ × を出さない */
  onRemove?: () => void;
  /** × の説明（「履歴から消す」など）と、読み上げ用の文（「「○○」を履歴から消す」など） */
  removeLabel?: string;
  removeAriaLabel?: string;
  onPlaceWidget: (widget: Widget, state: WidgetState, at?: ViewportPoint) => Promise<MessageKey | null>;
  canvasDrop: CanvasDropTarget;
  /** 見本をドラッグしている（そのあいだパネルを薄くする） */
  onDraggingChange: (dragging: boolean) => void;
}

export default function WidgetListItem({
  widget: original,
  state,
  meta,
  description,
  onRemove,
  removeLabel,
  removeAriaLabel,
  onPlaceWidget,
  canvasDrop,
  onDraggingChange,
}: WidgetListItemProps) {
  const { t } = usePreferences();
  const [widget, setWidget] = useState(original);
  const [showPreview, setShowPreview] = useState(false);
  const { place, placed, pending, error } = usePlaceButton(() => onPlaceWidget(widget, state));
  const previewId = useId();

  return (
    <li className="widget-list__item">
      <div className="widget-list__info">
        <span className="widget-list__title">{widget.title}</span>
        <span className="widget__kind">{t(KIND_LABEL[widget.kind])}</span>
        {meta && <span className="widget-list__meta">{meta}</span>}
        {onRemove && (
          <button
            type="button"
            className="widget__icon-btn"
            onClick={onRemove}
            aria-label={removeAriaLabel}
            title={removeLabel}
          >
            ×
          </button>
        )}
      </div>
      {description && <p className="widget-list__desc">{description}</p>}

      <div className="widget-list__actions">
        <button
          type="button"
          className="widget__btn widget-list__preview-btn"
          onClick={() => setShowPreview((v) => !v)}
          aria-expanded={showPreview}
          aria-controls={previewId}
        >
          {t(showPreview ? "widgetList.hidePreview" : "widgetList.showPreview")}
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
        <div id={previewId} className="widget-list__preview">
          <ChatWidgetItem
            widget={widget}
            state={state}
            onWidgetChange={setWidget}
            onPlaceWidget={onPlaceWidget}
            canvasDrop={canvasDrop}
            onDraggingChange={onDraggingChange}
          />
        </div>
      ) : (
        error && (
          <p className="widget-list__error" role="alert">
            {t(error)}
          </p>
        )
      )}
    </li>
  );
}
