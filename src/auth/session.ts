import type { LoginResponse } from "../api/auth";

/**
 * ログイン状態の保存。
 * 「ログイン状態を保持する」ON → localStorage（ブラウザを閉じても残る）
 * OFF → sessionStorage（タブを閉じると消える）
 */
export type Session = LoginResponse;

const KEY = "mc.session";

const isExpired = (token: string): boolean => {
  const payload = token.split(".")[1];
  if (!payload) return false; // JWT でない（モックのトークンなど）
  try {
    const { exp } = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof exp === "number" && exp * 1000 <= Date.now();
  } catch {
    return true;
  }
};

export function loadSession(): Session | null {
  for (const store of [localStorage, sessionStorage]) {
    const raw = store.getItem(KEY);
    if (!raw) continue;
    try {
      const s = JSON.parse(raw) as Session;
      if (s?.token && s.user && !isExpired(s.token)) return s;
    } catch {
      /* 壊れたデータは下で削除 */
    }
    store.removeItem(KEY);
  }
  return null;
}

export function saveSession(session: Session, remember: boolean): void {
  clearSession();
  (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
}

/** 保存中のセッションのユーザー情報だけを書き換える（設定画面でアカウント情報を変えたとき）。保存先はそのまま */
export function updateSessionUser(user: Session["user"]): Session | null {
  for (const store of [localStorage, sessionStorage]) {
    const raw = store.getItem(KEY);
    if (!raw) continue;
    try {
      const next: Session = { ...(JSON.parse(raw) as Session), user };
      store.setItem(KEY, JSON.stringify(next));
      return next;
    } catch {
      store.removeItem(KEY);
    }
  }
  return null;
}
