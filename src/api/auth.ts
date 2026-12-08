/**
 * 認証 API。VITE_USE_MOCK=true でモック、それ以外は /api/auth/login を呼ぶ。
 */

export interface LoginRequest {
  identifier: string; // ユーザー名またはメールアドレス
  password: string;
}

export interface LoginResponse {
  token: string;
  user: {
    id: string;
    name: string;
    email: string;
    /** admin なら管理画面（/admin）を開ける。古い保存データでは無いことがある */
    role?: "user" | "admin";
  };
}

export class AuthError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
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
    if (!ok) {
      throw new AuthError("ユーザー名またはパスワードが正しくありません。", 401);
    }
    return {
      token: "mock-token",
      user: { id: "u_001", name: "Demo User", email: "demo@example.com", role: "user" },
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
    const message =
      res.status === 401
        ? "ユーザー名またはパスワードが正しくありません。"
        : "ログインに失敗しました。時間をおいて再度お試しください。";
    throw new AuthError(message, res.status);
  }
  return (await res.json()) as LoginResponse;
}
