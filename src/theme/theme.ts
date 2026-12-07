import { useCallback, useEffect, useState } from "react";

/**
 * テーマ設定。
 *   system … 端末の設定に従う（既定）
 *   light / dark … 手動で固定
 * 選択は localStorage に保存し、<html data-theme="…"> で CSS に伝える。
 * 初回描画前の反映は index.html の先読みスクリプトが行う（チラつき防止）。キー名を変えるときは両方直すこと。
 */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "mc.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** ブラウザ上部の色（モバイルのアドレスバー等）。index.css の --c-bg と同じ値 */
const THEME_COLOR: Record<ResolvedTheme, string> = { light: "#fafaf9", dark: "#0e0e10" };

const isPreference = (v: unknown): v is ThemePreference =>
  v === "system" || v === "light" || v === "dark";

export function loadThemePreference(): ThemePreference {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isPreference(v) ? v : "system";
  } catch {
    return "system";
  }
}

const systemTheme = (): ResolvedTheme =>
  window.matchMedia?.(DARK_QUERY).matches ? "dark" : "light";

export const resolveTheme = (pref: ThemePreference): ResolvedTheme =>
  pref === "system" ? systemTheme() : pref;

/** <html> と theme-color メタタグに反映する */
function applyTheme(pref: ThemePreference) {
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);

  // media 付きの theme-color は端末設定で切り替わる。手動固定のときは両方を同じ色にする
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const forScheme: ResolvedTheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = THEME_COLOR[pref === "system" ? forScheme : pref];
  });
}

/**
 * テーマの設定値・実際に表示中のテーマ・変更関数を返す。
 * 端末の設定変更や、別タブでの変更にも追従する。
 */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(loadThemePreference);
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(preference));

  useEffect(() => {
    applyTheme(preference);
    setResolved(resolveTheme(preference));

    if (preference !== "system" || !window.matchMedia) return;
    const mql = window.matchMedia(DARK_QUERY);
    const onChange = () => setResolved(systemTheme());
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [preference]);

  // 別のタブで変更されたら合わせる
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setPreferenceState(isPreference(e.newValue) ? e.newValue : "system");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setPreference = useCallback((pref: ThemePreference) => {
    try {
      if (pref === "system") localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, pref);
    } catch {
      /* プライベートモード等で保存できなくても、表示の切り替えは行う */
    }
    setPreferenceState(pref);
  }, []);

  return { preference, resolved, setPreference };
}
