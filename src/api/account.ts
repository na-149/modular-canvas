/**
 * 自分のアカウントの設定 API（server/src/account.js）。設定画面（歯車マーク）から使う。
 * エラーは AccountError の code で表し、画面が今の言語で文言を出す。
 */
import type { Language } from "../i18n/messages";
import type { ThemePreference } from "../theme/theme";
import type { SessionUser } from "./auth";

export type AccountField = "username" | "name" | "email" | "newPassword" | "currentPassword";

/**
 * code の例: login_required / wrong_password / too_many_attempts / reauth_required /
 *   username_invalid / name_invalid / email_invalid / password_weak / username_taken / email_taken / failed
 */
export class AccountError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly field?: AccountField,
  ) {
    super(code);
    this.name = "AccountError";
  }
}

async function call<T>(token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  let res: Response;
  try {
    res = await fetch(`/api/account${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new AccountError("network", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AccountError(data.code ?? "failed", res.status, data.field);
  return data as T;
}

export const fetchMe = (token: string) => call<{ user: SessionUser }>(token, "GET", "/me").then((r) => r.user);

export const savePreferences = (token: string, prefs: { language?: Language; theme?: ThemePreference }) =>
  call<{ user: SessionUser }>(token, "PATCH", "/preferences", prefs).then((r) => r.user);

/** 本人確認。成功すると、5 分間だけアカウント情報を変更できるトークンを返す */
export const verifyPassword = (token: string, password: string) =>
  call<{ reauthToken: string; expiresIn: number }>(token, "POST", "/verify", { password });

export interface ProfileChanges {
  username?: string;
  name?: string;
  email?: string;
  newPassword?: string;
}

export const updateProfile = (token: string, reauthToken: string, changes: ProfileChanges) =>
  call<{ user: SessionUser; changed: ("username" | "name" | "email" | "password")[] }>(
    token,
    "PATCH",
    "/profile",
    changes,
    { "X-Reauth-Token": reauthToken },
  );
