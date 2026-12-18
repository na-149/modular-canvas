-- ============================================================
-- ログインのロックアウト
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
--
-- パスワードを 5 回続けて間違えたアカウントはロックし、そのユーザー名（メールアドレスでも）ではログインできなくする。
-- ロックは時間がたっても解けない。管理者が管理画面（/admin のアカウント）の「ロックを解除」で戻す。
-- 管理アカウント admin のロックは、サーバーを起動し直すと解ける（server/src/admin.js の syncAdminPassword）。
-- 回数の数え方とロックは server/src/index.js（ログイン）で行う。
-- ============================================================
USE canvas;

-- users に、続けて間違えた回数の列を足す（あるか確かめてから）
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'failed_login_count'
);
SET @sql := IF(@has_col = 0,
  "ALTER TABLE users ADD COLUMN failed_login_count INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'パスワードを続けて間違えた回数（ログインに成功するか、ロックを解除すると 0 に戻る）'",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- users に、ロックした日時の列を足す（空ならロックしていない）
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'locked_at'
);
SET @sql := IF(@has_col = 0,
  "ALTER TABLE users ADD COLUMN locked_at DATETIME(3) NULL COMMENT 'ロックした日時（UTC）。空ならロックしていない'",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------
-- ログイン履歴に、失敗の理由「locked（ロック中のアカウント）」を記録できるようにする
-- ------------------------------------------------------------
USE canvas_logs;

-- 失敗の理由の決まり（CHECK）に locked を足す。まだ入っていないときだけ付け直す
SET @has_locked := (
  SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'canvas_logs' AND CONSTRAINT_NAME = 'login_logs_reason_chk'
     AND CHECK_CLAUSE LIKE '%locked%'
);
SET @sql := IF(@has_locked = 0,
  "ALTER TABLE login_logs
     DROP CHECK login_logs_reason_chk,
     ADD CONSTRAINT login_logs_reason_chk
       CHECK (failure_reason IN ('user_not_found', 'wrong_password', 'locked', 'invalid_request', 'server_error'))",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

ALTER TABLE login_logs MODIFY failure_reason VARCHAR(32)
  COMMENT '失敗の理由: user_not_found=存在しないユーザー / wrong_password=パスワード違い / locked=ロック中のアカウント / invalid_request=入力不足 / server_error=サーバーの不具合';

-- ビュー「ログイン履歴」（02_logs.sql）を、ロック中の言い回しを足したものに置き換える。
-- 02_logs.sql のあとに流れるので、こちらが最後に残る
CREATE OR REPLACE VIEW `ログイン履歴` AS
SELECT
  id                                                                   AS `番号`,
  DATE_FORMAT(CONVERT_TZ(occurred_at, '+00:00', '+09:00'), '%Y/%m/%d %H:%i:%s') AS `日時（日本時間）`,
  CASE WHEN success THEN '成功' ELSE '失敗' END                          AS `結果`,
  CASE
    WHEN success                            THEN 'ログインしました'
    WHEN failure_reason = 'wrong_password'  THEN 'パスワードが違います'
    WHEN failure_reason = 'locked'          THEN 'ロック中のアカウントです'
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
