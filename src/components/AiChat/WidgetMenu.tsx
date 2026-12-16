import { KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * ウィジェットを右クリックしたときに出すメニュー（Widgets.tsx の WidgetCard が出す）。
 * 押した場所に出し、画面からはみ出すときは内側へずらす。
 * メニューの外を押す・Esc・画面のスクロールで閉じる。↑↓ で選び、Enter で決める。
 */
export interface WidgetMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  /** 削除のように取り消しにくいもの（赤で出す） */
  danger?: boolean;
}

interface WidgetMenuProps {
  /** 出す場所（画面の座標） */
  x: number;
  y: number;
  label: string;
  items: WidgetMenuItem[];
  onClose: () => void;
}

/** 画面のふちから空ける幅 */
const MARGIN = 8;

export default function WidgetMenu({ x, y, label, items, onClose }: WidgetMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  /** 開く前に選んでいた所（最初の描画のときに覚える。そのあと最初の項目へ移るため） */
  const opener = useRef(document.activeElement as HTMLElement | null);

  // はみ出さないようにずらし、最初の項目を選ぶ
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN)),
    });
    el.querySelector<HTMLButtonElement>("button")?.focus();
  }, [x, y]);

  // 閉じたら、開く前に選んでいた所（見出しなど）へ戻る（メニューの中か何もない所にいるときだけ）
  useEffect(() => {
    const menu = ref.current;
    const back = opener.current;
    return () => {
      const now = document.activeElement;
      if (now === document.body || now === null || menu?.contains(now)) back?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    const close = () => onClose();
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("wheel", close, { passive: true });
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("wheel", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const move: Record<string, number> = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 };
    if (e.key in move) {
      e.preventDefault();
      buttons[(move[e.key] + buttons.length) % buttons.length]?.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      onClose();
    }
  };

  // カードの transform や overflow に影響されないように、body の直下に出す
  return createPortal(
    <div
      ref={ref}
      className="widget-menu"
      role="menu"
      aria-label={label}
      style={pos}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        // カードの右クリック（メニューを開き直す）まで伝えない
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          className={`widget-menu__item${item.danger ? " widget-menu__item--danger" : ""}`}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
