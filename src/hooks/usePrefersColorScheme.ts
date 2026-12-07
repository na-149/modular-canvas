import { useEffect, useState } from "react";

export type ColorScheme = "light" | "dark";

const QUERY = "(prefers-color-scheme: dark)";

const getScheme = (): ColorScheme => {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia(QUERY).matches ? "dark" : "light";
};

/**
 * OS / ブラウザのカラースキーム設定を購読して返すフック。
 * システム設定が切り替わると即座に再レンダリングされる。
 * 配色そのものは CSS の prefers-color-scheme で適用し、
 * このフックは JS 側で値が必要な場面（meta theme-color、Canvas 描画など）に使う。
 */
export function usePrefersColorScheme(): ColorScheme {
  const [scheme, setScheme] = useState<ColorScheme>(getScheme);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mql = window.matchMedia(QUERY);
    const onChange = (e: MediaQueryListEvent) =>
      setScheme(e.matches ? "dark" : "light");

    setScheme(mql.matches ? "dark" : "light");
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return scheme;
}
