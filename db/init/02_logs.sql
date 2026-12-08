-- ============================================================
-- ログ用データベース canvas_logs（アプリ本体の canvas とは別 DB）
--
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）。
-- 手で流し直すとき:
--   docker compose run --rm migrate
-- 見方は db/README.md を参照。
-- ============================================================
CREATE DATABASE IF NOT EXISTS canvas_logs
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- アプリのユーザー（canvas）にもログ用 DB を使えるようにする
GRANT ALL PRIVILEGES ON canvas_logs.* TO 'canvas'@'%';

USE canvas_logs;

-- ------------------------------------------------------------
-- 元データ（プログラムが書き込むテーブル）。人が読むときは下のビューを使う。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS login_logs (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY
                 COMMENT '通し番号',
  occurred_at    DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3))
                 COMMENT '試行した日時（UTC）',
  success        BOOLEAN         NOT NULL
                 COMMENT '1 = ログイン成功 / 0 = 失敗',
  identifier     VARCHAR(255)
                 COMMENT '入力されたユーザー名またはメールアドレス（小文字に統一）',
  user_id        INT UNSIGNED
                 COMMENT '該当したユーザーの番号（canvas DB の users.id）。存在しないユーザーなら空',
  user_name      VARCHAR(255)
                 COMMENT '該当したユーザーの表示名（記録した時点のもの）',
  failure_reason VARCHAR(32)
                 COMMENT '失敗の理由: user_not_found=存在しないユーザー / wrong_password=パスワード違い / invalid_request=入力不足 / server_error=サーバーの不具合',
  ip             VARCHAR(45)
                 COMMENT '接続元のIPアドレス',
  user_agent     VARCHAR(512)
                 COMMENT 'ブラウザが送ってきた識別文字列（そのまま保存）',
  browser        VARCHAR(64)
                 COMMENT 'user_agent から読み取ったブラウザ名',
  os             VARCHAR(64)
                 COMMENT 'user_agent から読み取ったOS名',
  CONSTRAINT login_logs_reason_chk
    CHECK (failure_reason IN ('user_not_found', 'wrong_password', 'invalid_request', 'server_error')),
  CONSTRAINT login_logs_success_chk
    CHECK (success = (failure_reason IS NULL)),
  INDEX login_logs_occurred_at_idx (occurred_at DESC),
  INDEX login_logs_identifier_idx  (identifier, occurred_at DESC),
  INDEX login_logs_ip_idx          (ip, occurred_at DESC)
) COMMENT = 'ログイン試行の元データ（1回の試行につき1行）。人が見るときはビュー「ログイン履歴」を使う。パスワードは記録しない。';

-- ------------------------------------------------------------
-- 人が読むためのビュー（列名・値をすべて日本語に）
-- 日本時間 = UTC + 9 時間
-- ------------------------------------------------------------

-- ログインの記録を新しい順に日本語で表示する。まずはこれを見る。
CREATE OR REPLACE VIEW `ログイン履歴` AS
SELECT
  id                                                                   AS `番号`,
  DATE_FORMAT(CONVERT_TZ(occurred_at, '+00:00', '+09:00'), '%Y/%m/%d %H:%i:%s') AS `日時（日本時間）`,
  CASE WHEN success THEN '成功' ELSE '失敗' END                          AS `結果`,
  CASE
    WHEN success                            THEN 'ログインしました'
    WHEN failure_reason = 'wrong_password'  THEN 'パスワードが違います'
    WHEN failure_reason = 'user_not_found'  THEN '登録されていないユーザーです'
    WHEN failure_reason = 'invalid_request' THEN 'IDかパスワードが未入力です'
    WHEN failure_reason = 'server_error'    THEN 'サーバーの不具合で処理できませんでした'
    ELSE '不明'
  END                                                                  AS `内容`,
  COALESCE(identifier, '（なし）')                                      AS `入力されたID`,
  COALESCE(user_name, '－')                                             AS `ユーザー名`,
  COALESCE(ip, '不明')                                                  AS `接続元IP`,
  CASE
    WHEN ip IS NULL                                                     THEN '不明'
    WHEN ip = '::1' OR INET_ATON(ip) BETWEEN INET_ATON('127.0.0.0') AND INET_ATON('127.255.255.255')
                                                                        THEN 'このPC'
    WHEN INET_ATON(ip) BETWEEN INET_ATON('10.0.0.0')    AND INET_ATON('10.255.255.255')
      OR INET_ATON(ip) BETWEEN INET_ATON('172.16.0.0')  AND INET_ATON('172.31.255.255')
      OR INET_ATON(ip) BETWEEN INET_ATON('192.168.0.0') AND INET_ATON('192.168.255.255')
      OR LOWER(ip) LIKE 'fc%' OR LOWER(ip) LIKE 'fd%'                    THEN '内部ネットワーク'
    ELSE '外部'
  END                                                                  AS `接続元の種類`,
  COALESCE(browser, '不明')                                             AS `ブラウザ`,
  COALESCE(os, '不明')                                                  AS `OS`
FROM login_logs
ORDER BY id DESC;

-- 1日ごとのログイン成功・失敗の回数（日本時間で集計）。失敗が急に増えた日は要確認。
CREATE OR REPLACE VIEW `ログイン集計_日別` AS
SELECT
  DATE_FORMAT(CONVERT_TZ(occurred_at, '+00:00', '+09:00'), '%Y/%m/%d')       AS `日付`,
  COUNT(*)                                                                  AS `試行回数`,
  SUM(success)                                                              AS `成功`,
  SUM(NOT success)                                                          AS `失敗`,
  SUM(failure_reason = 'wrong_password')                                    AS `うちパスワード違い`,
  SUM(failure_reason = 'user_not_found')                                    AS `うち未登録ユーザー`,
  COUNT(DISTINCT CASE WHEN success THEN user_id END)                        AS `ログインした人数`
FROM login_logs
GROUP BY `日付`
ORDER BY `日付` DESC;
