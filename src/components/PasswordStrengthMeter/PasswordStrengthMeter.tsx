import { useMemo } from "react";
import { PASSWORD_RULES, passwordStrength } from "../../auth/passwordPolicy";
import "./PasswordStrengthMeter.css";

interface PasswordStrengthMeterProps {
  password: string;
  /** ユーザー名・メールアドレス・表示名など（パスワードに含まれていたら安全度を下げる） */
  personal?: string[];
  /** aria-describedby から参照するための id */
  id?: string;
}

/**
 * パスワード入力欄の下に出す安全度メーター。
 * 5 段階のバー・判定の言葉・満たした条件のチェック・強くするためのヒントを表示する。
 */
export default function PasswordStrengthMeter({ password, personal = [], id }: PasswordStrengthMeterProps) {
  const personalKey = personal.join("\n");
  const strength = useMemo(
    () => passwordStrength(password, personalKey.split("\n")),
    [password, personalKey],
  );
  const empty = password.length === 0;

  return (
    <div id={id} className="pw-meter" data-level={empty ? "none" : strength.level}>
      <div className="pw-meter__head">
        <div
          className="pw-meter__bar"
          role="meter"
          aria-label="パスワードの安全度"
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={empty ? 0 : strength.level}
          aria-valuetext={empty ? "未入力" : strength.label}
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className={`pw-meter__seg ${!empty && i <= strength.level ? "is-on" : ""}`} />
          ))}
        </div>
        <span className="pw-meter__label" aria-live="polite">
          安全度: <strong>{empty ? "－" : strength.label}</strong>
        </span>
      </div>

      <ul className="pw-meter__rules" aria-label="パスワードの条件">
        {PASSWORD_RULES.map((rule) => {
          const ok = rule.test(password);
          return (
            <li key={rule.id} className={ok ? "is-ok" : undefined}>
              <span className="pw-meter__mark" aria-hidden="true">
                {ok ? "✓" : ""}
              </span>
              {rule.label}
              <span className="visually-hidden">{ok ? "（満たしています）" : "（まだです）"}</span>
            </li>
          );
        })}
      </ul>

      {!empty && strength.hints.length > 0 && (
        <p className="pw-meter__hint">{strength.hints[0]}</p>
      )}
    </div>
  );
}
