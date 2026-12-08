/**
 * パスワードの条件と安全度の判定。
 * 条件はサーバー（server/src/passwordPolicy.js）と同じにすること。
 */

export const PASSWORD_MIN_LENGTH = 6;
/** bcrypt は 72 バイトまでしか見ないので、それより長いものは受け付けない */
export const PASSWORD_MAX_LENGTH = 72;

/** 使える記号（半角の記号すべて）。画面には代表的なものを例として出す */
export const SYMBOL_EXAMPLES = "@ . , ! ? _ -";
const SYMBOL = /[!-/:-@[-`{-~]/;

export interface PasswordRule {
  id: "length" | "lower" | "upper" | "digit" | "symbol";
  label: string;
  test: (pw: string) => boolean;
}

export const PASSWORD_RULES: PasswordRule[] = [
  { id: "length", label: `${PASSWORD_MIN_LENGTH} 文字以上`, test: (pw) => pw.length >= PASSWORD_MIN_LENGTH },
  { id: "lower", label: "英小文字（a〜z）", test: (pw) => /[a-z]/.test(pw) },
  { id: "upper", label: "英大文字（A〜Z）", test: (pw) => /[A-Z]/.test(pw) },
  { id: "digit", label: "数字（0〜9）", test: (pw) => /[0-9]/.test(pw) },
  { id: "symbol", label: `記号（${SYMBOL_EXAMPLES} など）`, test: (pw) => SYMBOL.test(pw) },
];

/** 条件を満たしていなければ、その理由（日本語）を返す。満たしていれば null */
export function passwordProblem(pw: string): string | null {
  if (!pw) return "パスワードを入力してください。";
  if (!/^[!-~]+$/.test(pw)) return "パスワードに使えるのは半角の英数字と記号だけです（空白・全角は使えません）。";
  if (pw.length > PASSWORD_MAX_LENGTH) return `パスワードは ${PASSWORD_MAX_LENGTH} 文字以内にしてください。`;
  const missing = PASSWORD_RULES.filter((r) => !r.test(pw)).map((r) => r.label);
  return missing.length ? `パスワードには次を含めてください: ${missing.join("、")}` : null;
}

export type StrengthLevel = 0 | 1 | 2 | 3 | 4;

export const STRENGTH_LABELS: Record<StrengthLevel, string> = {
  0: "とても弱い",
  1: "弱い",
  2: "普通",
  3: "強い",
  4: "とても強い",
};

export interface PasswordStrength {
  level: StrengthLevel;
  label: string;
  /** 強くするためのヒント（大事な順） */
  hints: string[];
}

/** よく使われる・推測されやすい言葉（小文字で比べる） */
const COMMON_WORDS = [
  "password", "passw0rd", "qwerty", "admin", "welcome", "letmein", "iloveyou", "monkey",
  "dragon", "abc123", "111111", "123456", "123123", "000000", "test", "guest", "user", "login",
  "canvas", "modular",
];

/** キーボードや並び順で続く文字（abc, 123, qwe など） */
const SEQUENCES = ["abcdefghijklmnopqrstuvwxyz", "0123456789", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

function hasSequence(pw: string, min = 3): boolean {
  const lower = pw.toLowerCase();
  for (const seq of SEQUENCES) {
    for (const s of [seq, [...seq].reverse().join("")]) {
      for (let i = 0; i + min <= s.length; i++) {
        if (lower.includes(s.slice(i, i + min))) return true;
      }
    }
  }
  return false;
}

/**
 * 安全度を 0〜4 の 5 段階で判定する（画面のメーター用の目安）。
 * 文字の種類と長さから「総当たりで当てるのにかかる手間」を見積もり、
 * 推測されやすい並び（繰り返し・連番・よくある言葉・自分の名前）があれば下げる。
 *
 * @param personal ユーザー名・メールアドレス・表示名など、本人に関係する言葉
 */
export function passwordStrength(pw: string, personal: string[] = []): PasswordStrength {
  if (!pw) return { level: 0, label: STRENGTH_LABELS[0], hints: [] };

  const lower = pw.toLowerCase();
  const hints: string[] = [];

  // 文字の種類の数と長さから、組み合わせの多さ（ビット数）を見積もる
  const pool =
    (/[a-z]/.test(pw) ? 26 : 0) +
    (/[A-Z]/.test(pw) ? 26 : 0) +
    (/[0-9]/.test(pw) ? 10 : 0) +
    (SYMBOL.test(pw) ? 32 : 0);
  const uniqueChars = new Set(pw).size;
  // 同じ文字ばかりだと実質短いのと同じなので、異なる文字の数も加味する
  const effectiveLength = Math.min(pw.length, uniqueChars * 1.5);
  let bits = effectiveLength * Math.log2(Math.max(pool, 2));

  // 本人の情報やよくある言葉は、真っ先に試されるので「弱い」までにする
  let cap: StrengthLevel = 4;
  const personalWords = personal
    .flatMap((p) => p.toLowerCase().split(/[@.\s_-]+/))
    .filter((w) => w.length >= 3);
  if (personalWords.some((w) => lower.includes(w))) {
    bits -= 20;
    cap = 1;
    hints.push("ユーザー名やメールアドレスを含めないでください。");
  }
  if (COMMON_WORDS.some((w) => lower.includes(w))) {
    bits -= 18;
    cap = 1;
    hints.push("「password」「admin」など、よく使われる言葉は避けてください。");
  }
  if (/(.)\1\1/.test(pw)) {
    bits -= 10;
    hints.push("同じ文字を 3 回以上続けないでください。");
  }
  if (hasSequence(pw)) {
    bits -= 10;
    hints.push("「abc」「123」「qwe」のような並びは避けてください。");
  }
  if (/(19|20)\d\d/.test(pw)) {
    bits -= 8;
    hints.push("生まれ年や西暦は推測されやすいので避けてください。");
  }

  let level: StrengthLevel = bits < 30 ? 0 : bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;

  // 条件を満たしていないうちも「弱い」まで
  const missing = PASSWORD_RULES.filter((r) => !r.test(pw));
  if (missing.length > 0) cap = Math.min(cap, 1) as StrengthLevel;
  if (level > cap) level = cap;

  if (level < 3 && pw.length < 12) hints.push("12 文字以上にすると、ぐっと強くなります。");

  return { level, label: STRENGTH_LABELS[level], hints };
}
