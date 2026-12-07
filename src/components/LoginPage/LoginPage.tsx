import { FormEvent, KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { AuthError, login, LoginResponse } from "../../api/auth";
import "./LoginPage.css";

interface LoginPageProps {
  /** ログイン成功時に呼ばれる。remember は「ログイン状態を保持する」の値 */
  onSuccess?: (res: LoginResponse, remember: boolean) => void;
  appName?: string;
}

type FieldErrors = Partial<Record<"identifier" | "password", string>>;

export default function LoginPage({ onSuccess, appName = "Modular Canvas" }: LoginPageProps) {
  const uid = useId();
  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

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
    if (!identifier.trim()) errors.identifier = "ユーザー名またはメールアドレスを入力してください。";
    if (!password) errors.password = "パスワードを入力してください。";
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
          ? err.message
          : "サーバーに接続できませんでした。ネットワークを確認してください。",
      );
      setPassword("");
      setSubmitting(false);
      // 送信中は disabled なので、解除されてからフォーカスを戻す
      requestAnimationFrame(() => passwordRef.current?.focus());
    }
  };

  const trackCapsLock = (e: KeyboardEvent<HTMLInputElement>) => {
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
            <h1 className="login__title">{appName} にサインイン</h1>
            <p className="login__subtitle">アカウント情報を入力してください。</p>
          </header>

          <form className="login__form" onSubmit={handleSubmit} noValidate>
            <div className="login__field">
              <label htmlFor={idInput} className="login__label">
                ユーザー名またはメールアドレス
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
                パスワード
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
                  aria-label={showPassword ? "パスワードを隠す" : "パスワードを表示"}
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
                  Caps Lock がオンになっています。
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
              <span>ログイン状態を保持する</span>
            </label>

            <div className="login__alert" role="alert">
              {formError}
            </div>

            <button
              type="submit"
              className="login__submit"
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting && <span className="login__spinner" aria-hidden="true" />}
              <span>{submitting ? "サインイン中…" : "サインイン"}</span>
            </button>
          </form>

          {import.meta.env.DEV && (
            <p className="login__demo">
              開発用アカウント: <code>demo</code> / <code>password</code>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

/** 広い画面で左側に出す、キャンバス上のモジュールを模した装飾 */
function Showcase({ appName }: { appName: string }) {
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
        モジュールを並べて、
        <br />
        自分だけのキャンバスを組み立てる。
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

function EyeIcon() {
  return (
    <svg {...iconProps}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg {...iconProps}>
      <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
      <path d="m3 3 18 18" />
    </svg>
  );
}
