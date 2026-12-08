import { ChangeEvent, FormEvent, InputHTMLAttributes, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AuthError, LoginResponse, signup, SignupField } from "../../api/auth";
import { emailError, nameError, serverFieldErrorKey, usernameError } from "../../auth/accountValidation";
import { PASSWORD_MAX_LENGTH, passwordProblem } from "../../auth/passwordPolicy";
import { Translate, useFixedTheme, usePreferences } from "../../preferences/PreferencesProvider";
import { EyeIcon, EyeOffIcon, Showcase } from "../LoginPage/LoginPage";
import PasswordStrengthMeter from "../PasswordStrengthMeter/PasswordStrengthMeter";
import "../LoginPage/LoginPage.css";
import "./SignupPage.css";

interface SignupPageProps {
  /** 作成に成功したら呼ばれる（そのままログイン状態にする） */
  onSuccess: (res: LoginResponse) => void;
  appName?: string;
}

type Field = SignupField | "confirm";
type Values = Record<Field, string>;
type Errors = Partial<Record<Field, string>>;

/** 入力のチェック（サーバー server/src/passwordPolicy.js と同じ条件） */
function validate(v: Values, t: Translate): Errors {
  const e: Errors = {};
  const u = usernameError(v.username);
  if (u) e.username = t(u);
  const n = nameError(v.name);
  if (n) e.name = t(n);
  const m = emailError(v.email);
  if (m) e.email = t(m);
  const pw = passwordProblem(v.password, t);
  if (pw) e.password = pw;
  if (!v.confirm) e.confirm = t("field.confirmRequired");
  else if (v.confirm !== v.password) e.confirm = t("field.confirmMismatch");
  return e;
}

const FIELD_ORDER: Field[] = ["username", "name", "email", "password", "confirm"];

export default function SignupPage({ onSuccess, appName = "Modular Canvas" }: SignupPageProps) {
  const { t, language, theme } = usePreferences();
  useFixedTheme("light"); // ログイン前の画面は設定に関係なくライト（作るアカウントには選んである設定を保存する）
  const uid = useId();
  const refs = {
    username: useRef<HTMLInputElement>(null),
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  const [values, setValues] = useState<Values>({ username: "", name: "", email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    refs.username.current?.focus();
  }, []);

  const set = (field: Field) => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setValues((v) => ({ ...v, [field]: value }));
    if (errors[field]) setErrors((x) => ({ ...x, [field]: undefined }));
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const found = validate(values, t);
    setErrors(found);
    setFormError(null);
    const first = FIELD_ORDER.find((f) => found[f]);
    if (first) return refs[first].current?.focus();

    setSubmitting(true);
    try {
      const res = await signup({
        username: values.username,
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
        language,
        theme,
      });
      onSuccess(res);
    } catch (err) {
      setSubmitting(false);
      const key = err instanceof AuthError ? serverFieldErrorKey(err.code) : null;
      if (err instanceof AuthError && err.field && (key || err.field === "password")) {
        // 「このユーザー名はすでに使われています」などは、その欄の下に出す
        const field = err.field;
        setErrors((x) => ({
          ...x,
          [field]: key ? t(key) : (passwordProblem(values.password, t) ?? t("signup.failed")),
        }));
        requestAnimationFrame(() => refs[field].current?.focus());
      } else {
        setFormError(err instanceof AuthError ? t("signup.failed") : t("common.networkError"));
      }
    }
  };

  const id = (f: Field) => `${uid}-${f}`;
  const describedBy = (f: Field, ...more: (string | false)[]) =>
    [errors[f] && `${id(f)}-err`, ...more].filter(Boolean).join(" ") || undefined;

  const errorText = (f: Field) =>
    errors[f] && (
      <p id={`${id(f)}-err`} className="login__hint login__hint--error">
        {errors[f]}
      </p>
    );

  const textField = (
    f: "username" | "name" | "email",
    label: string,
    props: InputHTMLAttributes<HTMLInputElement>,
    note?: string,
  ) => (
    <div className="login__field">
      <label htmlFor={id(f)} className="login__label">
        {label}
      </label>
      <input
        ref={refs[f]}
        id={id(f)}
        name={f}
        className="login__input"
        value={values[f]}
        onChange={set(f)}
        aria-invalid={!!errors[f]}
        aria-describedby={describedBy(f, !!note && `${id(f)}-note`)}
        disabled={submitting}
        {...props}
      />
      {errorText(f) ??
        (note && (
          <p id={`${id(f)}-note`} className="login__hint signup__note">
            {note}
          </p>
        ))}
    </div>
  );

  return (
    <div className="login">
      <Showcase appName={appName} />

      <main className="login__main">
        <div className="login__panel">
          <header className="login__header">
            <span className="brand-mark" aria-hidden="true" />
            <h1 className="login__title">{t("signup.title")}</h1>
            <p className="login__subtitle">{t("signup.subtitle", { app: appName })}</p>
          </header>

          <form className="login__form" onSubmit={handleSubmit} noValidate>
            {textField(
              "username",
              t("signup.username"),
              { type: "text", autoComplete: "username", autoCapitalize: "none", spellCheck: false, maxLength: 32 },
              t("signup.usernameNote"),
            )}
            {textField("name", t("signup.name"), { type: "text", autoComplete: "name", maxLength: 50 }, t("signup.nameNote"))}
            {textField("email", t("signup.email"), {
              type: "email",
              inputMode: "email",
              autoComplete: "email",
              autoCapitalize: "none",
              spellCheck: false,
              maxLength: 255,
            })}

            <div className="login__field">
              <label htmlFor={id("password")} className="login__label">
                {t("signup.password")}
              </label>
              <div className="login__input-wrap">
                <input
                  ref={refs.password}
                  id={id("password")}
                  name="new-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  maxLength={PASSWORD_MAX_LENGTH}
                  className="login__input login__input--with-action"
                  value={values.password}
                  onChange={set("password")}
                  aria-invalid={!!errors.password}
                  aria-describedby={describedBy("password", `${id("password")}-meter`)}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="login__toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
                  aria-pressed={showPassword}
                  aria-controls={id("password")}
                  disabled={submitting}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
              <PasswordStrengthMeter
                id={`${id("password")}-meter`}
                password={values.password}
                personal={[values.username, values.email, values.name]}
              />
              {errorText("password")}
            </div>

            <div className="login__field">
              <label htmlFor={id("confirm")} className="login__label">
                {t("signup.confirm")}
              </label>
              <input
                ref={refs.confirm}
                id={id("confirm")}
                name="confirm-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                maxLength={PASSWORD_MAX_LENGTH}
                className="login__input"
                value={values.confirm}
                onChange={set("confirm")}
                aria-invalid={!!errors.confirm}
                aria-describedby={describedBy("confirm")}
                disabled={submitting}
              />
              {errorText("confirm") ??
                (values.confirm && values.confirm === values.password && (
                  <p className="login__hint signup__match">{t("signup.confirmMatch")}</p>
                ))}
            </div>

            <div className="login__alert" role="alert">
              {formError}
            </div>

            <button type="submit" className="login__submit" disabled={submitting} aria-busy={submitting}>
              {submitting && <span className="login__spinner" aria-hidden="true" />}
              <span>{submitting ? t("signup.submitting") : t("signup.submit")}</span>
            </button>
          </form>

          <p className="login__switch">
            {t("signup.haveAccount")} <Link to="/login">{t("signup.signIn")}</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
