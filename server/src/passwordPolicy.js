/**
 * アカウント作成時の入力チェック（サーバー側）。
 * パスワードの条件は画面側（src/auth/passwordPolicy.ts）と同じにすること。
 * 画面のチェックはすり抜けられるので、サーバーでも必ず確かめる。
 */

export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 72; // bcrypt は 72 バイトまでしか見ない

const SYMBOL = /[!-/:-@[-`{-~]/;

const RULES = [
  [(pw) => pw.length >= PASSWORD_MIN_LENGTH, `${PASSWORD_MIN_LENGTH} 文字以上`],
  [(pw) => /[a-z]/.test(pw), "英小文字（a〜z）"],
  [(pw) => /[A-Z]/.test(pw), "英大文字（A〜Z）"],
  [(pw) => /[0-9]/.test(pw), "数字（0〜9）"],
  [(pw) => SYMBOL.test(pw), "記号（@ . , ! ? _ - など）"],
];

/** パスワードが条件を満たさなければ理由を返す。満たしていれば null */
export function passwordProblem(pw) {
  if (typeof pw !== "string" || !pw) return "パスワードを入力してください";
  if (!/^[!-~]+$/.test(pw)) return "パスワードに使えるのは半角の英数字と記号だけです（空白・全角は使えません）";
  if (pw.length > PASSWORD_MAX_LENGTH) return `パスワードは ${PASSWORD_MAX_LENGTH} 文字以内にしてください`;
  const missing = RULES.filter(([test]) => !test(pw)).map(([, label]) => label);
  return missing.length ? `パスワードには次を含めてください: ${missing.join("、")}` : null;
}

/** ユーザー名: 3〜32 文字の半角英数字と _ . - */
export const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,32}$/;

/** メールアドレス: 厳密ではなく「@ の前後に文字があり、ドメインに . がある」程度 */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * アカウント作成の入力をまとめて確かめる。
 * @returns {{ field: string, message: string } | null}
 */
export function signupProblem({ username, name, email, password }) {
  if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) {
    return { field: "username", message: "ユーザー名は 3〜32 文字の半角英数字と _ . - で入力してください" };
  }
  if (typeof name !== "string" || !name.trim() || [...name.trim()].length > 50) {
    return { field: "name", message: "表示名は 1〜50 文字で入力してください" };
  }
  if (typeof email !== "string" || email.length > 255 || !EMAIL_PATTERN.test(email)) {
    return { field: "email", message: "メールアドレスの形式が正しくありません" };
  }
  const pw = passwordProblem(password);
  if (pw) return { field: "password", message: pw };
  return null;
}
