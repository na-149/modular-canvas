/**
 * User-Agent 文字列から、人が読めるブラウザ名と OS 名を取り出す（主要なものだけの簡易判定）。
 * 判定の順番が大事: Edge や Opera も "Chrome/" を含むので先に調べる。
 *
 * @param {string | undefined} ua
 * @returns {{ browser: string | null, os: string | null }}
 */
export function parseUserAgent(ua) {
  if (!ua) return { browser: null, os: null };
  return { browser: detectBrowser(ua), os: detectOs(ua) };
}

const BROWSERS = [
  [/Edg(?:A|iOS)?\/(\d+)/, "Edge"],
  [/OPR\/(\d+)/, "Opera"],
  [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+)/, "Firefox"],
  [/(?:Chrome|CriOS)\/(\d+)/, "Chrome"],
  [/Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari\//, "Safari"],
  [/curl\/(\d+)/, "curl（コマンド）"],
];

function detectBrowser(ua) {
  for (const [re, name] of BROWSERS) {
    const m = ua.match(re);
    if (m) return `${name} ${m[1]}`;
  }
  return "その他";
}

function detectOs(ua) {
  if (/Windows NT/.test(ua)) return "Windows";
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS / iPadOS";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Linux/.test(ua)) return "Linux";
  return "不明";
}
