import { useMemo } from "react";
import { PASSWORD_RULES, passwordStrength, ruleLabel, STRENGTH_LABEL_KEYS } from "../../auth/passwordPolicy";
import { usePreferences } from "../../preferences/PreferencesProvider";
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
  const { t } = usePreferences();
  const personalKey = personal.join("\n");
  const strength = useMemo(
    () => passwordStrength(password, personalKey.split("\n")),
    [password, personalKey],
  );
  const empty = password.length === 0;
  const label = t(STRENGTH_LABEL_KEYS[strength.level]);

  return (
    <div id={id} className="pw-meter" data-level={empty ? "none" : strength.level}>
      <div className="pw-meter__head">
        <div
          className="pw-meter__bar"
          role="meter"
          aria-label={t("pw.meterAria")}
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={empty ? 0 : strength.level}
          aria-valuetext={empty ? t("pw.meterEmpty") : label}
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className={`pw-meter__seg ${!empty && i <= strength.level ? "is-on" : ""}`} />
          ))}
        </div>
        <span className="pw-meter__label" aria-live="polite">
          {t("pw.meterLabel")}: <strong>{empty ? "－" : label}</strong>
        </span>
      </div>

      <ul className="pw-meter__rules" aria-label={t("pw.rulesAria")}>
        {PASSWORD_RULES.map((rule) => {
          const ok = rule.test(password);
          return (
            <li key={rule.id} className={ok ? "is-ok" : undefined}>
              <span className="pw-meter__mark" aria-hidden="true">
                {ok ? "✓" : ""}
              </span>
              {ruleLabel(rule.id, t)}
              <span className="visually-hidden">{ok ? t("pw.ruleMet") : t("pw.ruleNotMet")}</span>
            </li>
          );
        })}
      </ul>

      {!empty && strength.hints.length > 0 && <p className="pw-meter__hint">{t(strength.hints[0])}</p>}
    </div>
  );
}
