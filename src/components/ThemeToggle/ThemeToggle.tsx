import { useId, type ReactElement } from "react";
import { ThemePreference, useTheme } from "../../theme/theme";
import "./ThemeToggle.css";

const OPTIONS: { value: ThemePreference; label: string; Icon: () => ReactElement }[] = [
  { value: "system", label: "システム設定に従う", Icon: MonitorIcon },
  { value: "light", label: "ライトモード", Icon: SunIcon },
  { value: "dark", label: "ダークモード", Icon: MoonIcon },
];

/**
 * テーマ切り替え（システム / ライト / ダーク）。
 * ラジオボタンで作っているので、矢印キーでも切り替えられる。
 */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  const name = useId();

  return (
    <div className={`theme-toggle ${className}`} role="radiogroup" aria-label="テーマ">
      {OPTIONS.map(({ value, label, Icon }) => (
        <label key={value} className="theme-toggle__option" title={label}>
          <input
            type="radio"
            name={name}
            value={value}
            checked={preference === value}
            onChange={() => setPreference(value)}
            className="theme-toggle__input"
          />
          <span className="theme-toggle__icon" aria-hidden="true">
            <Icon />
          </span>
          <span className="theme-toggle__label">{label}</span>
        </label>
      ))}
    </div>
  );
}

const iconProps = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function MonitorIcon() {
  return (
    <svg {...iconProps}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg {...iconProps}>
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
    </svg>
  );
}
