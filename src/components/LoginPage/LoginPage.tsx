import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { usePrefersColorScheme } from "../../hooks/usePrefersColorScheme";
import { AuthError, login, LoginResponse } from "../../api/auth";
import "./LoginPage.css";

interface LoginPageProps {
  /** ログイン成功時に呼ばれる（トークン保存・画面遷移などは呼び出し側で） */
  onSuccess?: (res: LoginResponse) => void;
  appName?: string;
}

type FieldErrors = Partial<Record<"identifier" | "password", string>>;

export default function LoginPage({
  onSuccess,
  appName = "Modular Canvas",
}: LoginPageProps) {
  const scheme = usePrefersColorScheme();
  const uid = useId();
  const identifierRef = useRef<HTMLInputElement>(null);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // ブラウザの UI（アドレスバー等）の色もシステム設定に追従させる
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = scheme === "dark" ? "#0e0e10" : "#fafaf9";
  }, [scheme]);

  useEffect(() => {
    identifierRef.current?.focus();
  }, []);

  const validate = (): FieldErrors => {
    const errors: FieldErrors = {};
    if (!identifier.trim()) errors.identifier = "ユーザー名またはメールを入力してください。";
    if (!password) errors.password = "パスワードを入力してください。";
    return errors;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const errors = validate();
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const res = await login({ identifier: identifier.trim(), password });
      onSuccess?.(res);
    } catch (err) {
      setFormError(
        err instanceof AuthError
          ? err.message
          : "通信エラーが発生しました。接続を確認してください。"
      );
      setPassword("");
    } finally {
      setSubmitting(false);
    }
  };

  const idInput = `${uid}-identifier`;
  const pwInput = `${uid}-password`;

  return (
    <main className="login">
      <div className="login__panel">
        <header className="login__header">
          <span className="login__mark" aria-hidden="true" />
          <h1 className="login__title">{appName}</h1>
          <p className="login__subtitle">サインインして続行</p>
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
                aria-invalid={!!fieldErrors.password}
                aria-describedby={fieldErrors.password ? `${pwInput}-err` : undefined}
                disabled={submitting}
              />
              <button
                type="button"
                className="login__toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "パスワードを隠す" : "パスワードを表示"}
                aria-pressed={showPassword}
                disabled={submitting}
              >
                {showPassword ? "隠す" : "表示"}
              </button>
            </div>
            {fieldErrors.password && (
              <p id={`${pwInput}-err`} className="login__hint login__hint--error">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <div className="login__alert" role="alert" aria-live="assertive">
            {formError}
          </div>

          <button type="submit" className="login__submit" disabled={submitting} aria-busy={submitting}>
            {submitting ? <span className="login__spinner" aria-hidden="true" /> : null}
            <span>{submitting ? "サインイン中…" : "サインイン"}</span>
          </button>
        </form>
      </div>
    </main>
  );
}
