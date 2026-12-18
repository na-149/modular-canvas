/**
 * 認証 API。VITE_USE_MOCK=true でモック、それ以外は /api/auth/... を呼ぶ。
 * エラーは AuthError の code で表し、画面が今の言語で文言を出す。
 */
import type { Language } from "../i18n/messages";
import type { ThemePreference } from "../theme/theme";

export interface LoginRequest {
  identifier: string; // ユーザー名またはメールアドレス
  password: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  /** 古い保存データでは無いことがある（ログインし直すか、起動時の読み直しで入る） */
  username?: string;
  /** admin なら管理画面（/admin）を開ける */
  role?: "user" | "admin";
  language?: Language;
  theme?: ThemePreference;
}

export interface LoginResponse {
  token: string;
  user: SessionUser;
}

export interface SignupRequest {
  username: string;
  name: string;
  email: string;
  password: string;
  /** 作成した時点の画面の言語・テーマ（アカウントに保存される） */
  language?: Language;
  theme?: ThemePreference;
}

export type SignupField = "username" | "name" | "email" | "password";

/**
 * code の例: invalid_credentials / account_locked（パスワードを続けて間違えてロックされた）/ login_failed / signup_failed /
 *   username_invalid / name_invalid / email_invalid / password_weak / username_taken / email_taken
 */
export class AuthError extends Error {
  constructor(
    public readonly code: string,
    public readonly status?: number,
    /** どの入力欄の問題か（アカウント作成のとき） */
    public readonly field?: SignupField,
  ) {
    super(code);
    this.name = "AuthError";
  }
}

const USE_MOCK = import.meta.env.VITE_USE_MOCK === "true";
const API_BASE = "/api";

const MOCK_USER = {
  identifier: ["demo", "demo@example.com"],
  password: "password",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function login(req: LoginRequest): Promise<LoginResponse> {
  if (USE_MOCK) {
    await sleep(700);
    const ok =
      MOCK_USER.identifier.includes(req.identifier.trim().toLowerCase()) &&
      req.password === MOCK_USER.password;
    if (!ok) throw new AuthError("invalid_credentials", 401);
    return {
      token: "mock-token",
      user: { id: "u_001", username: "demo", name: "Demo User", email: "demo@example.com", role: "user" },
    };
  }

  // --- 実 API（VITE_USE_MOCK が "true" 以外のとき） ---
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    const code = res.status === 401 ? "invalid_credentials" : res.status === 423 ? "account_locked" : "login_failed";
    throw new AuthError(code, res.status);
  }
  return (await res.json()) as LoginResponse;
}

/** アカウントを作る。成功したらログインと同じ形で返す（そのままログイン状態にできる） */
export async function signup(req: SignupRequest): Promise<LoginResponse> {
  if (USE_MOCK) {
    await sleep(700);
    return {
      token: "mock-token",
      user: { id: "u_new", username: req.username, name: req.name, email: req.email, role: "user" },
    };
  }

  const res = await fetch(`${API_BASE}/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: string; field?: SignupField };
    throw new AuthError(body.code ?? "signup_failed", res.status, body.field);
  }
  return (await res.json()) as LoginResponse;
}
