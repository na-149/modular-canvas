-- ============================================================
-- ログ用データベース canvas_logs（アプリ本体の canvas とは別 DB）
--
-- 初回起動時（ボリュームが空のとき）は自動で実行される。
-- 何度実行しても同じ結果になるので、既存環境への反映もこのファイルを流すだけでよい:
--   docker compose exec -T db psql -U canvas -d canvas < db/init/02_logs.sql
-- 見方は db/README.md を参照。
-- ============================================================
SELECT 'CREATE DATABASE canvas_logs'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'canvas_logs')\gexec

-- このDBに接続したときの時刻表示を日本時間にする
ALTER DATABASE canvas_logs SET timezone TO 'Asia/Tokyo';

\connect canvas_logs

-- ------------------------------------------------------------
-- 元データ（プログラムが書き込むテーブル）。人が読むときは下のビューを使う。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS login_logs (
  id             BIGSERIAL PRIMARY KEY,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  success        BOOLEAN     NOT NULL,
  identifier     TEXT,
  user_id        INTEGER,
  failure_reason TEXT
    CHECK (failure_reason IN ('user_not_found', 'wrong_password', 'invalid_request', 'server_error')),
  ip             INET,
  user_agent     TEXT,
  CHECK (success = (failure_reason IS NULL))
);

-- 後から追加した列（既存環境にも足す）
ALTER TABLE login_logs ADD COLUMN IF NOT EXISTS user_name TEXT;
ALTER TABLE login_logs ADD COLUMN IF NOT EXISTS browser   TEXT;
ALTER TABLE login_logs ADD COLUMN IF NOT EXISTS os        TEXT;

CREATE INDEX IF NOT EXISTS login_logs_occurred_at_idx ON login_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS login_logs_identifier_idx  ON login_logs (identifier, occurred_at DESC);
CREATE INDEX IF NOT EXISTS login_logs_ip_idx          ON login_logs (ip, occurred_at DESC);

COMMENT ON TABLE  login_logs                IS 'ログイン試行の元データ（1回の試行につき1行）。人が見るときはビュー「ログイン履歴」を使う。パスワードは記録しない。';
COMMENT ON COLUMN login_logs.id             IS '通し番号';
COMMENT ON COLUMN login_logs.occurred_at    IS '試行した日時';
COMMENT ON COLUMN login_logs.success        IS 'true = ログイン成功 / false = 失敗';
COMMENT ON COLUMN login_logs.identifier     IS '入力されたユーザー名またはメールアドレス（小文字に統一）';
COMMENT ON COLUMN login_logs.user_id        IS '該当したユーザーの番号（canvas DB の users.id）。存在しないユーザーなら空';
COMMENT ON COLUMN login_logs.user_name      IS '該当したユーザーの表示名（記録した時点のもの）';
COMMENT ON COLUMN login_logs.failure_reason IS '失敗の理由: user_not_found=存在しないユーザー / wrong_password=パスワード違い / invalid_request=入力不足 / server_error=サーバーの不具合';
COMMENT ON COLUMN login_logs.ip             IS '接続元のIPアドレス';
COMMENT ON COLUMN login_logs.user_agent     IS 'ブラウザが送ってきた識別文字列（そのまま保存）';
COMMENT ON COLUMN login_logs.browser        IS 'user_agent から読み取ったブラウザ名';
COMMENT ON COLUMN login_logs.os             IS 'user_agent から読み取ったOS名';

-- ------------------------------------------------------------
-- 人が読むためのビュー（列名・値をすべて日本語に）
-- ------------------------------------------------------------
DROP VIEW IF EXISTS "ログイン履歴";
DROP VIEW IF EXISTS "ログイン集計_日別";

CREATE VIEW "ログイン履歴" AS
WITH base AS (
  SELECT *,
         -- "::ffff:192.168.0.1" のような IPv4 の表記ゆれを "192.168.0.1" にそろえる
         CASE WHEN host(ip) LIKE '::ffff:%' THEN substr(host(ip), 8) ELSE host(ip) END AS ip_text
    FROM login_logs
)
SELECT
  id                                                            AS "番号",
  to_char(occurred_at AT TIME ZONE 'Asia/Tokyo', 'YYYY/MM/DD HH24:MI:SS') AS "日時（日本時間）",
  CASE WHEN success THEN '成功' ELSE '失敗' END                   AS "結果",
  CASE
    WHEN success                           THEN 'ログインしました'
    WHEN failure_reason = 'wrong_password' THEN 'パスワードが違います'
    WHEN failure_reason = 'user_not_found' THEN '登録されていないユーザーです'
    WHEN failure_reason = 'invalid_request' THEN 'IDかパスワードが未入力です'
    WHEN failure_reason = 'server_error'   THEN 'サーバーの不具合で処理できませんでした'
    ELSE '不明'
  END                                                           AS "内容",
  COALESCE(identifier, '（なし）')                               AS "入力されたID",
  COALESCE(user_name, '－')                                      AS "ユーザー名",
  COALESCE(ip_text, '不明')                                      AS "接続元IP",
  CASE
    WHEN ip_text IS NULL                                     THEN '不明'
    WHEN ip_text::inet <<= '127.0.0.0/8' OR ip_text = '::1'  THEN 'このPC'
    WHEN ip_text::inet <<= '10.0.0.0/8'
      OR ip_text::inet <<= '172.16.0.0/12'
      OR ip_text::inet <<= '192.168.0.0/16'
      OR ip_text::inet <<= 'fc00::/7'                        THEN '内部ネットワーク'
    ELSE '外部'
  END                                                           AS "接続元の種類",
  COALESCE(browser, '不明')                                      AS "ブラウザ",
  COALESCE(os, '不明')                                           AS "OS"
FROM base
ORDER BY id DESC;

COMMENT ON VIEW "ログイン履歴" IS 'ログインの記録を新しい順に日本語で表示する。まずはこれを見る。';

CREATE VIEW "ログイン集計_日別" AS
SELECT
  to_char(date_trunc('day', occurred_at AT TIME ZONE 'Asia/Tokyo'), 'YYYY/MM/DD') AS "日付",
  count(*)                                                     AS "試行回数",
  count(*) FILTER (WHERE success)                              AS "成功",
  count(*) FILTER (WHERE NOT success)                          AS "失敗",
  count(*) FILTER (WHERE failure_reason = 'wrong_password')    AS "うちパスワード違い",
  count(*) FILTER (WHERE failure_reason = 'user_not_found')    AS "うち未登録ユーザー",
  count(DISTINCT user_id) FILTER (WHERE success)               AS "ログインした人数"
FROM login_logs
GROUP BY 1
ORDER BY 1 DESC;

COMMENT ON VIEW "ログイン集計_日別" IS '1日ごとのログイン成功・失敗の回数（日本時間で集計）。失敗が急に増えた日は要確認。';
