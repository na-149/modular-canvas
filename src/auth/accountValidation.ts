import type { MessageKey } from "../i18n/messages";

/**
 * アカウント情報の入力チェック（アカウント作成と設定画面で共通）。
 * サーバー（server/src/passwordPolicy.js）と同じ条件。問題があれば文言のキーを返す。
 */
const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const usernameError = (v: string): MessageKey | null =>
  USERNAME_PATTERN.test(v) ? null : "field.usernameInvalid";

export const nameError = (v: string): MessageKey | null => {
  const name = v.trim();
  return name && [...name].length <= 50 ? null : "field.nameInvalid";
};

export const emailError = (v: string): MessageKey | null =>
  EMAIL_PATTERN.test(v.trim()) && v.length <= 255 ? null : "field.emailInvalid";

/** サーバーから返ってきたエラーの code を文言のキーに直す（パスワードの code は除く） */
export function serverFieldErrorKey(code: string): MessageKey | null {
  switch (code) {
    case "username_invalid":
      return "field.usernameInvalid";
    case "name_invalid":
      return "field.nameInvalid";
    case "email_invalid":
      return "field.emailInvalid";
    case "username_taken":
      return "field.usernameTaken";
    case "email_taken":
      return "field.emailTaken";
    default:
      return null;
  }
}
