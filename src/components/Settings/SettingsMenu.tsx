import {
  ChangeEvent,
  FormEvent,
  InputHTMLAttributes,
  ReactElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { SessionUser } from "../../api/auth";
import { AccountError, fetchMe, savePreferences, updateProfile, verifyPassword } from "../../api/account";
import { emailError, nameError, serverFieldErrorKey, usernameError } from "../../auth/accountValidation";
import { PASSWORD_MAX_LENGTH, passwordProblem } from "../../auth/passwordPolicy";
import { Language, LANGUAGES, MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";
import type { ThemePreference } from "../../theme/theme";
import { EyeIcon, EyeOffIcon } from "../LoginPage/LoginPage";
import PasswordStrengthMeter from "../PasswordStrengthMeter/PasswordStrengthMeter";
import "./SettingsMenu.css";

interface SettingsMenuProps {
  token: string;
  user: SessionUser;
  /** サーバーで自分の情報が変わったとき（ヘッダーの表示名などを更新する） */
  onUserUpdated: (user: SessionUser) => void;
  /**
   * ほかの所（アカウントのメニューの「アカウント設定」など）から開くときの合図。
   * 値が変わるたびに、tab のタブでパネルを開く
   */
  openRequest?: { tab: SettingsTab; at: number } | null;
}

/**
 * 上部バーの端に置く歯車マーク。押すと右から設定パネルが開く。
 *   一般: 言語・外観（ライト / ダーク）
 *   アカウント: 自分の情報の確認と変更（変更は今のパスワードで本人確認してから）
 */
export default function SettingsMenu({ token, user, onUserUpdated, openRequest }: SettingsMenuProps) {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const [initialTab, setInitialTab] = useState<SettingsTab>("general");
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!openRequest) return;
    setInitialTab(openRequest.tab);
    setOpen(true);
  }, [openRequest]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="settings-gear"
        onClick={() => {
          setInitialTab("general");
          setOpen(true);
        }}
        aria-label={t("settings.open")}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t("common.settings")}
      >
        <GearIcon />
      </button>
      {open && createPortal(<SettingsPanel token={token} user={user} onUserUpdated={onUserUpdated} onClose={close} initialTab={initialTab} />, document.body)}
    </>
  );
}

export type SettingsTab = "general" | "account";
type Tab = SettingsTab;

function SettingsPanel({
  token,
  user,
  onUserUpdated,
  onClose,
  initialTab,
}: SettingsMenuProps & { onClose: () => void; initialTab: Tab }) {
  const { t } = usePreferences();
  const [tab, setTab] = useState<Tab>(initialTab);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // 開いたらパネルにフォーカス。後ろの画面はスクロールさせない
  useEffect(() => {
    panelRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Esc で閉じる / Tab でパネルの外にフォーカスが出ないようにする。
  // 保存後などに押したボタンが消えるとフォーカスが body に移るので、パネルではなく document で受ける
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const inside = panel.contains(document.activeElement);
      if (!inside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="settings-layer">
      <div className="settings-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="settings-panel__head">
          <h2 id={titleId} className="settings-panel__title">
            {t("settings.title")}
          </h2>
          <button type="button" className="settings-icon-btn" onClick={onClose} aria-label={t("common.close")}>
            <CloseIcon />
          </button>
        </header>

        <div className="settings-tabs" role="tablist">
          {(
            [
              ["general", t("settings.tabGeneral")],
              ["account", t("settings.tabAccount")],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className="settings-tab"
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="settings-panel__body">
          {tab === "general" ? (
            <GeneralSection token={token} onUserUpdated={onUserUpdated} />
          ) : (
            <AccountSection token={token} user={user} onUserUpdated={onUserUpdated} />
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- 一般: 言語・外観 ---------- */

const THEME_OPTIONS: { value: ThemePreference; label: MessageKey; Icon: () => ReactElement }[] = [
  { value: "light", label: "settings.themeLight", Icon: SunIcon },
  { value: "dark", label: "settings.themeDark", Icon: MoonIcon },
];

function GeneralSection({ token, onUserUpdated }: { token: string; onUserUpdated: (u: SessionUser) => void }) {
  const { t, language, setLanguage, theme, setTheme } = usePreferences();
  const [saveFailed, setSaveFailed] = useState(false);
  const langName = useId();
  const themeName = useId();

  // 画面にはすぐ反映し、サーバーにも保存する（別の端末でログインしても同じ設定になる）
  const persist = (prefs: { language?: Language; theme?: ThemePreference }) => {
    setSaveFailed(false);
    savePreferences(token, prefs).then(onUserUpdated, () => setSaveFailed(true));
  };

  return (
    <div className="settings-sections">
      <section className="settings-section">
        <h3 className="settings-section__title">{t("settings.language")}</h3>
        <p className="settings-section__note">{t("settings.languageNote")}</p>
        <div className="settings-choices" role="radiogroup" aria-label={t("settings.language")}>
          {LANGUAGES.map(({ value, label }) => (
            <label key={value} className="settings-choice">
              <input
                type="radio"
                name={langName}
                checked={language === value}
                onChange={() => {
                  setLanguage(value);
                  persist({ language: value });
                }}
              />
              <span lang={value}>{label}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">{t("settings.appearance")}</h3>
        <p className="settings-section__note">{t("settings.appearanceNote")}</p>
        <div className="settings-choices" role="radiogroup" aria-label={t("settings.appearance")}>
          {THEME_OPTIONS.map(({ value, label, Icon }) => (
            <label key={value} className="settings-choice settings-choice--icon">
              <input
                type="radio"
                name={themeName}
                checked={theme === value}
                onChange={() => {
                  setTheme(value);
                  persist({ theme: value });
                }}
              />
              <span className="settings-choice__icon" aria-hidden="true">
                <Icon />
              </span>
              <span>{t(label)}</span>
            </label>
          ))}
        </div>
      </section>

      {saveFailed && (
        <p className="settings-msg settings-msg--warn" role="status">
          {t("settings.prefsSaveFailed")}
        </p>
      )}
    </div>
  );
}

/* ---------- アカウント: 表示 → 本人確認 → 変更 ---------- */

type Step = "view" | "verify" | "edit";
type EditField = "username" | "name" | "email" | "newPassword" | "confirm";

function AccountSection({ token, user, onUserUpdated }: { token: string; user: SessionUser; onUserUpdated: (u: SessionUser) => void }) {
  const { t } = usePreferences();
  const uid = useId();
  const [me, setMe] = useState<SessionUser>(user);
  const [loadFailed, setLoadFailed] = useState(false);
  const [step, setStep] = useState<Step>("view");
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);

  // 本人確認
  const [currentPassword, setCurrentPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reauth, setReauth] = useState<{ token: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const verifyRef = useRef<HTMLInputElement>(null);

  // 変更フォーム
  const [form, setForm] = useState<Record<EditField, string>>({ username: "", name: "", email: "", newPassword: "", confirm: "" });
  const [errors, setErrors] = useState<Partial<Record<EditField, string>>>({});
  const firstEditRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const prevStep = useRef(step);

  // 最新の情報を読む（古いログイン情報にはユーザー名が入っていないことがある）
  useEffect(() => {
    fetchMe(token).then(
      (fresh) => {
        setMe(fresh);
        onUserUpdated(fresh);
      },
      () => setLoadFailed(true),
    );
  }, [token]);

  // 本人確認の残り時間。切れたら確認からやり直し
  useEffect(() => {
    if (!reauth) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= reauth.expiresAt) {
        setReauth(null);
        setStep("verify");
        setVerifyError(t("account.reauthExpired"));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [reauth, t]);

  useEffect(() => {
    if (step === "verify") verifyRef.current?.focus();
    if (step === "edit") firstEditRef.current?.focus();
    // 保存・キャンセルで編集フォームが消えたら、フォーカスをパネル内のボタンに戻す
    if (step === "view" && prevStep.current !== "view") startRef.current?.focus();
    prevStep.current = step;
  }, [step]);

  const startVerify = () => {
    setNotice(null);
    setVerifyError(null);
    setCurrentPassword("");
    setStep("verify");
  };

  const cancel = () => {
    setStep("view");
    setReauth(null);
    setCurrentPassword("");
    setErrors({});
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!currentPassword) return setVerifyError(t("pw.required"));
    setBusy(true);
    setVerifyError(null);
    try {
      const r = await verifyPassword(token, currentPassword);
      setReauth({ token: r.reauthToken, expiresAt: Date.now() + r.expiresIn * 1000 });
      setNow(Date.now());
      setCurrentPassword("");
      setForm({ username: me.username ?? "", name: me.name, email: me.email, newPassword: "", confirm: "" });
      setErrors({});
      setStep("edit");
    } catch (err) {
      const code = err instanceof AccountError ? err.code : "failed";
      setVerifyError(
        code === "wrong_password"
          ? t("account.wrongPassword")
          : code === "too_many_attempts"
            ? t("account.tooManyAttempts")
            : code === "network"
              ? t("common.networkError")
              : t("account.saveFailed"),
      );
      setCurrentPassword("");
      requestAnimationFrame(() => verifyRef.current?.focus());
    } finally {
      setBusy(false);
    }
  };

  const validate = (): Partial<Record<EditField, string>> => {
    const e: Partial<Record<EditField, string>> = {};
    const u = usernameError(form.username);
    if (u) e.username = t(u);
    const n = nameError(form.name);
    if (n) e.name = t(n);
    const m = emailError(form.email);
    if (m) e.email = t(m);
    if (form.newPassword) {
      const p = passwordProblem(form.newPassword, t);
      if (p) e.newPassword = p;
      if (!form.confirm) e.confirm = t("field.confirmRequired");
      else if (form.confirm !== form.newPassword) e.confirm = t("field.confirmMismatch");
    }
    return e;
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !reauth) return;
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const r = await updateProfile(token, reauth.token, {
        username: form.username,
        name: form.name.trim(),
        email: form.email.trim(),
        newPassword: form.newPassword || undefined,
      });
      setMe(r.user);
      onUserUpdated(r.user);
      const LABEL: Record<string, MessageKey> = {
        username: "account.changedUsername",
        name: "account.changedName",
        email: "account.changedEmail",
        password: "account.changedPassword",
      };
      setNotice({
        kind: "ok",
        text: r.changed.length
          ? t("account.saved", { list: r.changed.map((c) => t(LABEL[c])).join(t("common.listSeparator")) })
          : t("account.noChanges"),
      });
      cancel();
    } catch (err) {
      const ae = err instanceof AccountError ? err : null;
      if (ae?.code === "reauth_required") {
        setReauth(null);
        setStep("verify");
        setVerifyError(t("account.reauthExpired"));
      } else if (ae?.field === "newPassword") {
        setErrors({ newPassword: passwordProblem(form.newPassword, t) ?? t("account.saveFailed") });
      } else if (ae?.field && ae.field !== "currentPassword" && serverFieldErrorKey(ae.code)) {
        setErrors({ [ae.field]: t(serverFieldErrorKey(ae.code)!) });
      } else {
        setNotice({ kind: "warn", text: ae?.code === "network" ? t("common.networkError") : t("account.saveFailed") });
      }
    } finally {
      setBusy(false);
    }
  };

  const set = (f: EditField) => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setForm((v) => ({ ...v, [f]: value }));
    if (errors[f]) setErrors((x) => ({ ...x, [f]: undefined }));
  };

  const remaining = reauth ? Math.max(0, Math.ceil((reauth.expiresAt - now) / 1000)) : 0;
  const remainingText = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;

  const field = (f: EditField, label: string, props: InputHTMLAttributes<HTMLInputElement>, extra?: ReactElement | false) => (
    <div className="settings-field">
      <label htmlFor={`${uid}-${f}`} className="settings-field__label">
        {label}
      </label>
      <input
        ref={f === "username" ? firstEditRef : undefined}
        id={`${uid}-${f}`}
        className="settings-input"
        value={form[f]}
        onChange={set(f)}
        aria-invalid={!!errors[f]}
        aria-describedby={errors[f] ? `${uid}-${f}-err` : undefined}
        disabled={busy}
        {...props}
      />
      {extra}
      {errors[f] && (
        <p id={`${uid}-${f}-err`} className="settings-field__error">
          {errors[f]}
        </p>
      )}
    </div>
  );

  return (
    <div className="settings-sections">
      {notice && (
        <p className={`settings-msg settings-msg--${notice.kind}`} role="status">
          {notice.text}
        </p>
      )}

      {step === "view" && (
        <section className="settings-section">
          <h3 className="settings-section__title">{t("account.current")}</h3>
          {loadFailed && <p className="settings-msg settings-msg--warn">{t("account.loadFailed")}</p>}
          <dl className="settings-info">
            <dt>{t("account.username")}</dt>
            <dd className="mono">{me.username ?? "－"}</dd>
            <dt>{t("account.name")}</dt>
            <dd>{me.name}</dd>
            <dt>{t("account.email")}</dt>
            <dd>{me.email}</dd>
          </dl>
          <button ref={startRef} type="button" className="settings-btn settings-btn--primary" onClick={startVerify}>
            <LockIcon />
            {t("account.edit")}
          </button>
        </section>
      )}

      {step === "verify" && (
        <section className="settings-section">
          <h3 className="settings-section__title">
            <LockIcon />
            {t("account.verifyTitle")}
          </h3>
          <p className="settings-section__note">{t("account.verifyText")}</p>
          <form onSubmit={handleVerify} noValidate className="settings-form">
            <div className="settings-field">
              <label htmlFor={`${uid}-current`} className="settings-field__label">
                {t("account.currentPassword")}
              </label>
              <div className="settings-input-wrap">
                <input
                  ref={verifyRef}
                  id={`${uid}-current`}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="settings-input settings-input--with-action"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    setVerifyError(null);
                  }}
                  aria-invalid={!!verifyError}
                  aria-describedby={verifyError ? `${uid}-current-err` : undefined}
                  disabled={busy}
                />
                <button
                  type="button"
                  className="settings-input-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
              {verifyError && (
                <p id={`${uid}-current-err`} className="settings-field__error" role="alert">
                  {verifyError}
                </p>
              )}
            </div>
            <div className="settings-actions">
              <button type="button" className="settings-btn" onClick={cancel} disabled={busy}>
                {t("common.cancel")}
              </button>
              <button type="submit" className="settings-btn settings-btn--primary" disabled={busy} aria-busy={busy}>
                {busy ? t("account.verifying") : t("account.verifySubmit")}
              </button>
            </div>
          </form>
        </section>
      )}

      {step === "edit" && (
        <section className="settings-section">
          <h3 className="settings-section__title">{t("account.editTitle")}</h3>
          <p className="settings-verified" role="status">
            <CheckIcon />
            {t("account.verifiedFor", { time: remainingText })}
          </p>
          <form onSubmit={handleSave} noValidate className="settings-form">
            {field("username", t("account.username"), {
              type: "text",
              autoComplete: "username",
              autoCapitalize: "none",
              spellCheck: false,
              maxLength: 32,
            })}
            {field("name", t("account.name"), { type: "text", autoComplete: "name", maxLength: 50 })}
            {field("email", t("account.email"), {
              type: "email",
              inputMode: "email",
              autoComplete: "email",
              autoCapitalize: "none",
              spellCheck: false,
              maxLength: 255,
            })}
            {field(
              "newPassword",
              t("account.newPassword"),
              { type: "password", autoComplete: "new-password", maxLength: PASSWORD_MAX_LENGTH },
              form.newPassword ? (
                <PasswordStrengthMeter password={form.newPassword} personal={[form.username, form.email, form.name]} />
              ) : (
                <p className="settings-field__note">{t("account.newPasswordNote")}</p>
              ),
            )}
            {form.newPassword &&
              field("confirm", t("account.confirmNewPassword"), {
                type: "password",
                autoComplete: "new-password",
                maxLength: PASSWORD_MAX_LENGTH,
              })}
            <div className="settings-actions">
              <button type="button" className="settings-btn" onClick={cancel} disabled={busy}>
                {t("common.cancel")}
              </button>
              <button type="submit" className="settings-btn settings-btn--primary" disabled={busy} aria-busy={busy}>
                {busy ? t("account.saving") : t("account.save")}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}

/* ---------- アイコン ---------- */

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function GearIcon() {
  return (
    <svg {...iconProps} width={20} height={20}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg {...iconProps}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg {...iconProps} width={16} height={16} aria-hidden="true">
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg {...iconProps} width={16} height={16} aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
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
