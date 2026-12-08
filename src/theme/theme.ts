/**
 * テーマ（外観）。light / dark のどちらか（既定はライト）。端末の設定には合わせない。
 * 選択は localStorage に保存し、<html data-theme="…"> で CSS に伝える（色は src/index.css の light-dark()）。
 * 初回描画前の反映は index.html の先読みスクリプトが行う（チラつき防止）。キー名を変えるときは両方直すこと。
 * 状態の管理は src/preferences/PreferencesProvider.tsx。
 */
export type ThemePreference = "light" | "dark";

export const DEFAULT_THEME: ThemePreference = "light";

const STORAGE_KEY = "mc.theme";

/** ブラウザ上部の色（モバイルのアドレスバー等）。index.css の --c-bg と同じ値 */
const THEME_COLOR: Record<ThemePreference, string> = { light: "#fafaf9", dark: "#0e0e10" };

export const isThemePreference = (v: unknown): v is ThemePreference => v === "light" || v === "dark";

/** 保存されていない値・以前の「端末に合わせる」（system）はライトとして扱う */
export const toThemePreference = (v: unknown): ThemePreference => (isThemePreference(v) ? v : DEFAULT_THEME);

export function loadThemePreference(): ThemePreference {
  try {
    return toThemePreference(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveThemePreference(pref: ThemePreference) {
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    /* プライベートモード等で保存できなくても、表示の切り替えは行う */
  }
}

/** <html> と theme-color メタタグに反映する */
export function applyTheme(pref: ThemePreference) {
  document.documentElement.setAttribute("data-theme", pref);
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[pref]);
}
