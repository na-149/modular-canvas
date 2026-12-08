/**
 * テーマ（外観）。
 *   system … 端末の設定に従う（既定）
 *   light / dark … 手動で固定
 * 選択は localStorage に保存し、<html data-theme="…"> で CSS に伝える（色は src/index.css の light-dark()）。
 * 初回描画前の反映は index.html の先読みスクリプトが行う（チラつき防止）。キー名を変えるときは両方直すこと。
 * 状態の管理は src/preferences/PreferencesProvider.tsx。
 */
export type ThemePreference = "system" | "light" | "dark";
type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "mc.theme";

/** ブラウザ上部の色（モバイルのアドレスバー等）。index.css の --c-bg と同じ値 */
const THEME_COLOR: Record<ResolvedTheme, string> = { light: "#fafaf9", dark: "#0e0e10" };

export const isThemePreference = (v: unknown): v is ThemePreference =>
  v === "system" || v === "light" || v === "dark";

export function loadThemePreference(): ThemePreference {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isThemePreference(v) ? v : "system";
  } catch {
    return "system";
  }
}

export function saveThemePreference(pref: ThemePreference) {
  try {
    if (pref === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    /* プライベートモード等で保存できなくても、表示の切り替えは行う */
  }
}

/** <html> と theme-color メタタグに反映する */
export function applyTheme(pref: ThemePreference) {
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);

  // media 付きの theme-color は端末設定で切り替わる。手動固定のときは両方を同じ色にする
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const forScheme: ResolvedTheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = THEME_COLOR[pref === "system" ? forScheme : pref];
  });
}
