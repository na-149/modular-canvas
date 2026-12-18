import { FormEvent, KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AuthError, login, LoginResponse } from "../../api/auth";
import { useFixedTheme, usePreferences } from "../../preferences/PreferencesProvider";
import "./LoginPage.css";

interface LoginPageProps {
  /** ログイン成功時に呼ばれる。remember は「ログイン状態を保持する」の値 */
  onSuccess?: (res: LoginResponse, remember: boolean) => void;
  appName?: string;
}

type FieldErrors = Partial<Record<"identifier" | "password", string>>;

/**
 * 開発用テストアカウント（db/init/01_schema.sql のデモユーザーと 03_admin.sql の管理者）。
 * 本番ビルドでは import.meta.env.DEV が false に置き換わり、値ごと取り除かれる。
 */
const TEST_ACCOUNTS = import.meta.env.DEV
  ? [
      { label: "login.demoTest", identifier: "demo", password: "password" } as const,
      { label: "login.demoAdmin", identifier: "admin", password: "admin1234" } as const,
    ]
  : [];

export default function LoginPage({ onSuccess, appName = "Modular Canvas" }: LoginPageProps) {
  const { t } = usePreferences();
  useFixedTheme("light"); // ログイン前の画面は設定に関係なくライト
  const uid = useId();
  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    identifierRef.current?.focus();
  }, []);

  const validate = (): FieldErrors => {
    const errors: FieldErrors = {};
    if (!identifier.trim()) errors.identifier = t("login.identifierRequired");
    if (!password) errors.password = t("login.passwordRequired");
    return errors;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const errors = validate();
    setFieldErrors(errors);
    setFormError(null);
    if (errors.identifier) return identifierRef.current?.focus();
    if (errors.password) return passwordRef.current?.focus();

    setSubmitting(true);
    try {
      const res = await login({ identifier: identifier.trim(), password });
      onSuccess?.(res, remember);
    } catch (err) {
      setFormError(
        err instanceof AuthError
          ? t(err.code === "invalid_credentials" ? "login.invalid" : err.code === "account_locked" ? "login.locked" : "login.failed")
          : t("common.networkError"),
      );
      setPassword("");
      setSubmitting(false);
      // 送信中は disabled なので、解除されてからフォーカスを戻す
      requestAnimationFrame(() => passwordRef.current?.focus());
    }
  };

  // テストアカウントを入力欄に入れ、すぐ Enter / クリックでサインインできるようにする
  const fillTestAccount = (account: (typeof TEST_ACCOUNTS)[number]) => {
    setIdentifier(account.identifier);
    setPassword(account.password);
    setFieldErrors({});
    setFormError(null);
    submitRef.current?.focus();
  };

  const trackCapsLock =(e: KeyboardEvent<HTMLInputElement>) => {
    setCapsLock(e.getModifierState?.("CapsLock") ?? false);
  };

  const idInput = `${uid}-identifier`;
  const pwInput = `${uid}-password`;
  const pwDescribedBy =
    [fieldErrors.password && `${pwInput}-err`, capsLock && `${pwInput}-caps`]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="login">
      <Showcase appName={appName} />

      <main className="login__main">
        <div className="login__panel">
          <header className="login__header">
            <span className="brand-mark" aria-hidden="true" />
            <h1 className="login__title">{t("login.title", { app: appName })}</h1>
            <p className="login__subtitle">{t("login.subtitle")}</p>
          </header>

          <form className="login__form" onSubmit={handleSubmit} noValidate>
            <div className="login__field">
              <label htmlFor={idInput} className="login__label">
                {t("login.identifier")}
              </label>
              <input
                ref={identifierRef}
                id={idInput}
                name="username"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                className="login__input"
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  if (fieldErrors.identifier) setFieldErrors((f) => ({ ...f, identifier: undefined }));
                }}
                aria-invalid={!!fieldErrors.identifier}
                aria-describedby={fieldErrors.identifier ? `${idInput}-err` : undefined}
                disabled={submitting}
              />
              {fieldErrors.identifier && (
                <p id={`${idInput}-err`} className="login__hint login__hint--error">
                  {fieldErrors.identifier}
                </p>
              )}
            </div>

            <div className="login__field">
              <label htmlFor={pwInput} className="login__label">
                {t("login.password")}
              </label>
              <div className="login__input-wrap">
                <input
                  ref={passwordRef}
                  id={pwInput}
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="login__input login__input--with-action"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }));
                  }}
                  onKeyDown={trackCapsLock}
                  onKeyUp={trackCapsLock}
                  onBlur={() => setCapsLock(false)}
                  aria-invalid={!!fieldErrors.password}
                  aria-describedby={pwDescribedBy}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="login__toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
                  aria-pressed={showPassword}
                  aria-controls={pwInput}
                  disabled={submitting}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
              {fieldErrors.password && (
                <p id={`${pwInput}-err`} className="login__hint login__hint--error">
                  {fieldErrors.password}
                </p>
              )}
              {capsLock && (
                <p id={`${pwInput}-caps`} className="login__hint login__hint--warning" role="status">
                  {t("login.capsLock")}
                </p>
              )}
            </div>

            <label className="login__check">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                disabled={submitting}
              />
              <span>{t("login.remember")}</span>
            </label>

            <div className="login__alert" role="alert">
              {formError}
            </div>

            <button
              ref={submitRef}
              type="submit"
              className="login__submit"
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting && <span className="login__spinner" aria-hidden="true" />}
              <span>{submitting ? t("login.submitting") : t("login.submit")}</span>
            </button>
          </form>

          <p className="login__switch">
            {t("login.noAccount")} <Link to="/signup">{t("login.createAccount")}</Link>
          </p>

          {TEST_ACCOUNTS.length > 0 && (
            <div className="login__demo">
              <div className="login__demo-buttons">
                {TEST_ACCOUNTS.map((account) => (
                  <button
                    key={account.identifier}
                    type="button"
                    className="login__demo-fill"
                    onClick={() => fillTestAccount(account)}
                    disabled={submitting}
                  >
                    {t("login.demoFill", { label: t(account.label) })}
                  </button>
                ))}
              </div>
              <p className="login__demo-note">
                {t("login.demoNote")} ·{" "}
                {TEST_ACCOUNTS.map((account, i) => (
                  <span key={account.identifier}>
                    {i > 0 && "、"}
                    <code>{account.identifier}</code> / <code>{account.password}</code>
                  </span>
                ))}
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

/** 広い画面で左側に出す、キャンバス上のモジュールを模した装飾 */
export function Showcase({ appName }: { appName: string }) {
  const { t } = usePreferences();
  return (
    <aside className="showcase" aria-hidden="true">
      <div className="showcase__brand">
        <span className="brand-mark" />
        {appName}
      </div>

      <div className="showcase__stage">
        <div className="tile tile--chart">
          <div className="tile__bar" />
          <div className="tile__chart">
            {[40, 64, 52, 82, 70, 92].map((h, i) => (
              <span key={i} style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>
        <div className="tile tile--note">
          <div className="tile__bar" />
          <div className="tile__line" style={{ width: "80%" }} />
          <div className="tile__line" style={{ width: "62%" }} />
          <div className="tile__line" style={{ width: "72%" }} />
        </div>
        <div className="tile tile--stat">
          <div className="tile__bar" />
          <div className="tile__big" />
          <div className="tile__line" style={{ width: "50%" }} />
        </div>
        <div className="tile tile--selected">
          <div className="tile__bar" />
          <div className="tile__line" style={{ width: "70%" }} />
          <div className="tile__line" style={{ width: "45%" }} />
          <i className="tile__handle tile__handle--tl" />
          <i className="tile__handle tile__handle--tr" />
          <i className="tile__handle tile__handle--bl" />
          <i className="tile__handle tile__handle--br" />
        </div>
      </div>

      <p className="showcase__tagline">
        {t("login.tagline")
          .split("\n")
          .map((line, i) => (
            <span key={i}>
              {i > 0 && <br />}
              {line}
            </span>
          ))}
      </p>
    </aside>
  );
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** 目のマーク（パスワードを表示する） */
export function EyeIcon() {
  return (
    <svg {...iconProps}>
      <path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12Z" />
      <circle cx="12" cy="12" r="3.25" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 斜線入りの目のマーク（パスワードを隠す） */
export function EyeOffIcon() {
  return (
    <svg {...iconProps}>
      {/* 斜線のまわりを切り抜いて、目と重なる部分にすき間を作る（背景色に依存しない） */}
      <mask id="login-eye-off-mask">
        <rect width="24" height="24" fill="white" />
        <path d="m3.5 3.5 17 17" stroke="black" strokeWidth={5} />
      </mask>
      <g mask="url(#login-eye-off-mask)">
        <path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12Z" />
        <circle cx="12" cy="12" r="3.25" fill="currentColor" stroke="none" />
      </g>
      <path d="m3.5 3.5 17 17" />
    </svg>
  );
}
