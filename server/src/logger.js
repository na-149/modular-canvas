/**
 * 日本語のログ出力。
 *   2026/12/08 10:15:02 [情報] サーバーを起動しました（ポート 3000）
 *   2026/12/08 10:16:55 [注意] ログイン失敗: demo パスワードが違います
 *   2026/12/08 10:17:03 [エラー] データベース（アプリ用）に接続できません
 *       └ 詳細: 接続先が起動していないか、接続を拒否されました（ECONNREFUSED: …）
 *
 * 時刻は日本時間。Docker Desktop の Logs タブや docker compose logs で色分けして表示される。
 * 色を付けたくないときは環境変数 NO_COLOR=1 を設定する。
 * DEBUG=1 のときだけ [詳細] とエラーのスタックトレースも出す。
 */

const LEVELS = {
  debug: { label: "詳細", color: "\x1b[90m", stream: "log" }, // 灰
  info: { label: "情報", color: "\x1b[36m", stream: "log" }, // 水色
  warn: { label: "注意", color: "\x1b[33m", stream: "warn" }, // 黄
  error: { label: "エラー", color: "\x1b[31m", stream: "error" }, // 赤
};
const RESET = "\x1b[0m";
const useColor = !process.env.NO_COLOR;
const showDebug = Boolean(process.env.DEBUG);

const timeFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const now = () => timeFormat.format(new Date());

/**
 * 管理画面のリアルタイムログ用に、直近のログをメモリに持っておく。
 * サーバーを再起動すると消える（残したい記録は DB に書く）。
 */
const HISTORY_SIZE = 500;
const history = [];
const listeners = new Set();
let seq = 0;

/** 直近のログ（古い順） */
export const recentLogs = () => history.slice();

/** 新しいログが出るたびに fn(entry) を呼ぶ。戻り値の関数で解除 */
export function onLog(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function write(level, message, detail) {
  if (level === "debug" && !showDebug) return;
  const { label, color, stream } = LEVELS[level];
  const time = now();
  const head = `${time} [${label}]`;

  // 2 行目以降（日本語は文字幅が揃わないので、字下げ位置は固定）
  const details = [];
  if (detail instanceof Error) {
    details.push(`└ 詳細: ${describeError(detail)}`);
    if (showDebug && detail.stack) details.push(...detail.stack.split("\n").slice(1).map((l) => `  ${l.trim()}`));
  } else if (detail !== undefined) {
    details.push(`└ 詳細: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
  }

  const indent = "    ";
  const lines = [`${useColor ? color + head + RESET : head} ${message}`, ...details.map((l) => indent + l)];
  console[stream](lines.join("\n"));

  const entry = { id: ++seq, time, level, label, message, detail: details.join("\n") || null };
  history.push(entry);
  if (history.length > HISTORY_SIZE) history.shift();
  for (const fn of listeners) {
    try {
      fn(entry);
    } catch {
      /* 受け取り側の不具合でログ出力を止めない */
    }
  }
}

/** よくあるエラーは日本語の説明を添える */
function describeError(err) {
  const hints = {
    ECONNREFUSED: "接続先が起動していないか、接続を拒否されました",
    ENOTFOUND: "接続先のホスト名が見つかりません",
    ETIMEDOUT: "接続がタイムアウトしました",
    ER_ACCESS_DENIED_ERROR: "データベースのユーザー名かパスワードが違います",
    ER_DBACCESS_DENIED_ERROR: "このデータベースを使う権限がありません（migrate が完了しているか確認してください）",
    ER_BAD_DB_ERROR: "データベースが存在しません（migrate が完了しているか確認してください）",
    ER_NO_SUCH_TABLE: "テーブルが存在しません（migrate が完了しているか確認してください）",
    PROTOCOL_CONNECTION_LOST: "データベースとの接続が切れました",
    PROTOCOL_SEQUENCE_TIMEOUT: "データベースから時間内に応答がありませんでした",
  };
  const hint = hints[err.code];
  return hint ? `${hint}（${err.code}: ${err.message}）` : err.message;
}

export const log = {
  debug: (message, detail) => write("debug", message, detail),
  info: (message, detail) => write("info", message, detail),
  warn: (message, detail) => write("warn", message, detail),
  error: (message, detail) => write("error", message, detail),
};

/** HTTP ステータスの日本語の説明 */
const STATUS_TEXT = {
  200: "成功",
  201: "作成しました",
  204: "成功（内容なし）",
  304: "変更なし",
  400: "入力に誤りがあります",
  401: "認証に失敗しました",
  403: "権限がありません",
  404: "見つかりません",
  409: "競合しています",
  413: "データが大きすぎます",
  429: "リクエストが多すぎます",
  500: "サーバーの不具合",
  503: "一時的に利用できません",
};

/** "?result=%E5%A4%B1%E6%95%97" を "?result=失敗" のように読める形にする（壊れた表記はそのまま） */
export function readableUrl(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/**
 * Express 用: リクエストごとに 1 行出す。
 *   POST /api/auth/login → 401 認証に失敗しました（12ms）
 * 5xx はエラー、それ以外は情報として出す。
 */
export function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number((process.hrtime.bigint() - start) / 1_000_000n);
    const status = res.statusCode;
    const text = STATUS_TEXT[status] ?? "";
    const message = `${req.method} ${readableUrl(req.originalUrl)} → ${status} ${text}（${ms}ms）`;
    if (status >= 500) log.error(message);
    else log.info(message);
  });
  next();
}
