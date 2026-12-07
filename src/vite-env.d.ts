/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" ならモック認証、それ以外はバックエンド API を呼ぶ */
  readonly VITE_USE_MOCK?: string;
}
