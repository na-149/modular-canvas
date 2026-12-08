/**
 * アカウントの入力チェック（サーバー側）。アカウント作成と、設定画面でのアカウント情報の変更で使う。
 * パスワードの条件は画面側（src/auth/passwordPolicy.ts）と同じにすること。
 * 画面のチェックはすり抜けられるので、サーバーでも必ず確かめる。
 *
 * 問題があれば { field, code, message } を返す。
 *   code は画面が自分の言語でメッセージを出すための目印、message はログ用の日本語。
 */

export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 72; // bcrypt は 72 バイトまでしか見ない

const SYMBOL = /[!-/:-@[-`{-~]/;

const RULES = [
  ["length", (pw) => pw.length >= PASSWORD_MIN_LENGTH, `${PASSWORD_MIN_LENGTH} 文字以上`],
  ["lower", (pw) => /[a-z]/.test(pw), "英小文字（a〜z）"],
  ["upper", (pw) => /[A-Z]/.test(pw), "英大文字（A〜Z）"],
  ["digit", (pw) => /[0-9]/.test(pw), "数字（0〜9）"],
  ["symbol", (pw) => SYMBOL.test(pw), "記号（@ . , ! ? _ - など）"],
];

/** パスワードが条件を満たさなければ { field, code, message, missing? } を返す。満たしていれば null */
export function passwordProblem(pw, field = "password") {
  if (typeof pw !== "string" || !pw) {
    return { field, code: "password_required", message: "パスワードを入力してください" };
  }
  if (!/^[!-~]+$/.test(pw)) {
    return { field, code: "password_charset", message: "パスワードに使えるのは半角の英数字と記号だけです（空白・全角は使えません）" };
  }
  if (pw.length > PASSWORD_MAX_LENGTH) {
    return { field, code: "password_too_long", message: `パスワードは ${PASSWORD_MAX_LENGTH} 文字以内にしてください` };
  }
  const missing = RULES.filter(([, test]) => !test(pw));
  if (missing.length) {
    return {
      field,
      code: "password_weak",
      missing: missing.map(([id]) => id),
      message: `パスワードには次を含めてください: ${missing.map(([, , label]) => label).join("、")}`,
    };
  }
  return null;
}

/** ユーザー名: 3〜32 文字の半角英数字と _ . - */
export const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,32}$/;

/** メールアドレス: 厳密ではなく「@ の前後に文字があり、ドメインに . がある」程度 */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function usernameProblem(username) {
  return typeof username === "string" && USERNAME_PATTERN.test(username)
    ? null
    : { field: "username", code: "username_invalid", message: "ユーザー名は 3〜32 文字の半角英数字と _ . - で入力してください" };
}

export function nameProblem(name) {
  return typeof name === "string" && name.trim() && [...name.trim()].length <= 50
    ? null
    : { field: "name", code: "name_invalid", message: "表示名は 1〜50 文字で入力してください" };
}

export function emailProblem(email) {
  return typeof email === "string" && email.length <= 255 && EMAIL_PATTERN.test(email.trim())
    ? null
    : { field: "email", code: "email_invalid", message: "メールアドレスの形式が正しくありません" };
}

/** アカウント作成の入力をまとめて確かめる */
export function signupProblem({ username, name, email, password }) {
  return usernameProblem(username) ?? nameProblem(name) ?? emailProblem(email) ?? passwordProblem(password);
}
