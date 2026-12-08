import { createContext, ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Language, MESSAGES, MessageKey } from "../i18n/messages";
import { applyTheme, isThemePreference, loadThemePreference, saveThemePreference, ThemePreference } from "../theme/theme";

/**
 * 表示の設定（言語・テーマ）をアプリ全体で共有する。
 * この端末の localStorage に保存し、ログイン中はサーバーにも保存する（サーバーへの保存は設定画面が行う）。
 * ログインしたときは、サーバーに保存されている値に合わせる（App.tsx）。
 */
const LANGUAGE_KEY = "mc.lang";

export const isLanguage = (v: unknown): v is Language => v === "ja" || v === "en";

function loadLanguage(): Language {
  try {
    const v = localStorage.getItem(LANGUAGE_KEY);
    if (isLanguage(v)) return v;
  } catch {
    /* 読めなければ既定値 */
  }
  return "ja";
}

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface Preferences {
  language: Language;
  setLanguage: (lang: Language) => void;
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  /** 今の言語の文言を返す。{name} は vars で置き換える */
  t: Translate;
  /** 画面ごとにテーマを固定する（useFixedTheme 用）。null で利用者の設定に戻す */
  setFixedTheme: (theme: "light" | "dark" | null) => void;
}

const PreferencesContext = createContext<Preferences | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(loadLanguage);
  const [theme, setThemeState] = useState<ThemePreference>(loadThemePreference);
  const [fixedTheme, setFixedTheme] = useState<"light" | "dark" | null>(null);

  useEffect(() => {
    document.documentElement.lang = language;
    try {
      localStorage.setItem(LANGUAGE_KEY, language);
    } catch {
      /* 保存できなくても表示は切り替える */
    }
  }, [language]);

  useEffect(() => {
    saveThemePreference(theme);
  }, [theme]);

  // 固定されている画面ではその色、それ以外は利用者の設定
  useLayoutEffect(() => {
    applyTheme(fixedTheme ?? theme);
  }, [theme, fixedTheme]);

  // 別のタブで変えられたら合わせる
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LANGUAGE_KEY && isLanguage(e.newValue)) setLanguageState(e.newValue);
      if (e.key === "mc.theme") setThemeState(isThemePreference(e.newValue) ? e.newValue : "system");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const t = useCallback<Translate>(
    (key, vars) => {
      const text = MESSAGES[language][key] ?? MESSAGES.ja[key] ?? key;
      return vars ? text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m)) : text;
    },
    [language],
  );

  const value = useMemo(
    () => ({ language, setLanguage: setLanguageState, theme, setTheme: setThemeState, t, setFixedTheme }),
    [language, theme, t],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("PreferencesProvider の中で使ってください");
  return value;
}

/**
 * この画面を表示しているあいだ、テーマを light / dark に固定する。
 * 画面を離れると利用者の設定に戻る。保存されている設定は変えない。
 * ログイン前の画面（ログイン・アカウント作成）はライトで固定している。
 * 最初の描画前の固定は index.html の先読みスクリプトが行う。
 */
export function useFixedTheme(theme: "light" | "dark") {
  const { setFixedTheme } = usePreferences();
  useLayoutEffect(() => {
    setFixedTheme(theme);
    return () => setFixedTheme(null);
  }, [theme, setFixedTheme]);
}
