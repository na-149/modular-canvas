import { useState } from "react";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";

/**
 * 「キャンバスに置く」ボタン（AI チャット・お気に入り・管理ウィジェット）。
 * 押した回数だけキャンバスに置く。置いているあいだも押せて、押した分はすべて置く。
 *   placed  … このボタンで置けた数
 *   pending … 置いている途中の数
 *   error   … 最後に失敗した理由（次に押すと消える）
 */
export function usePlaceButton<A extends unknown[]>(placeOne: (...args: A) => Promise<MessageKey | null>) {
  const [placed, setPlaced] = useState(0);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<MessageKey | null>(null);

  const place = async (...args: A) => {
    setPending((n) => n + 1);
    setError(null);
    const errorKey = await placeOne(...args);
    setPending((n) => n - 1);
    if (errorKey) setError(errorKey);
    else setPlaced((n) => n + 1);
  };

  return { place, placed, pending, error };
}

/** 「置いています…」「✓ 3 個置きました」 */
export function PlaceStatus({ placed, pending }: { placed: number; pending: number }) {
  const { t } = usePreferences();
  if (pending > 0) return <span className="ai-chat__place-pending" role="status">{t("chat.placing")}</span>;
  if (placed > 0)
    return (
      <span className="ai-chat__place-done" role="status">
        ✓ {t("chat.placedCount", { count: placed })}
      </span>
    );
  return null;
}
