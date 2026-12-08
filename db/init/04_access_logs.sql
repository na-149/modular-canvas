-- ============================================================
-- アクセス履歴（API への GET / POST などのリクエストを 1 回につき 1 行）
-- ログ用データベース canvas_logs に作る。
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）。
-- 見方は db/README.md を参照。
-- ============================================================
USE canvas_logs;

CREATE TABLE IF NOT EXISTS access_logs (
  id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT PRIMARY KEY
              COMMENT '通し番号',
  occurred_at DATETIME(3)       NOT NULL DEFAULT (UTC_TIMESTAMP(3))
              COMMENT 'レスポンスを返した日時（UTC）',
  method      VARCHAR(10)       NOT NULL
              COMMENT 'GET / POST など',
  path        VARCHAR(2048)     NOT NULL
              COMMENT 'リクエストされた URL（? 以降も含む。読める形に戻したもの）',
  status      SMALLINT UNSIGNED NOT NULL
              COMMENT 'HTTP ステータスコード（200 = 成功、401 = 認証失敗 など）',
  duration_ms INT UNSIGNED      NOT NULL
              COMMENT '処理にかかった時間（ミリ秒）',
  user_id     INT UNSIGNED
              COMMENT 'ログイン中のユーザーの番号（canvas DB の users.id）。未ログインなら空',
  ip          VARCHAR(45)
              COMMENT '接続元のIPアドレス',
  user_agent  VARCHAR(512)
              COMMENT 'ブラウザが送ってきた識別文字列（そのまま保存）',
  browser     VARCHAR(64)
              COMMENT 'user_agent から読み取ったブラウザ名',
  os          VARCHAR(64)
              COMMENT 'user_agent から読み取ったOS名',
  INDEX access_logs_occurred_at_idx (occurred_at DESC),
  INDEX access_logs_user_idx        (user_id, occurred_at DESC),
  INDEX access_logs_status_idx      (status, occurred_at DESC)
) COMMENT = 'API へのリクエストの元データ（1回につき1行）。人が見るときはビュー「アクセス履歴」を使う。';

-- 人が読むためのビュー（列名・値をすべて日本語に）。新しい順。
CREATE OR REPLACE VIEW `アクセス履歴` AS
SELECT
  a.id                                                                   AS `番号`,
  DATE_FORMAT(CONVERT_TZ(a.occurred_at, '+00:00', '+09:00'), '%Y/%m/%d %H:%i:%s') AS `日時（日本時間）`,
  a.method                                                               AS `方式`,
  a.path                                                                 AS `URL`,
  a.status                                                               AS `状態コード`,
  CASE
    WHEN a.status BETWEEN 200 AND 299 THEN '成功'
    WHEN a.status = 304               THEN '変更なし'
    WHEN a.status = 400               THEN '入力に誤りがあります'
    WHEN a.status = 401               THEN '認証に失敗しました'
    WHEN a.status = 403               THEN '権限がありません'
    WHEN a.status = 404               THEN '見つかりません'
    WHEN a.status BETWEEN 400 AND 499 THEN 'リクエストに誤りがあります'
    WHEN a.status >= 500              THEN 'サーバーの不具合'
    ELSE 'その他'
  END                                                                    AS `結果`,
  a.duration_ms                                                          AS `所要時間（ミリ秒）`,
  CASE
    WHEN a.user_id IS NULL THEN '（未ログイン）'
    ELSE COALESCE(u.name, CONCAT('（削除されたユーザー ', a.user_id, '）'))
  END                                                                    AS `ユーザー`,
  COALESCE(u.username, '－')                                             AS `ユーザー名`,
  COALESCE(a.ip, '不明')                                                 AS `接続元IP`,
  CASE
    WHEN a.ip IS NULL                                                   THEN '不明'
    WHEN a.ip = '::1' OR INET_ATON(a.ip) BETWEEN INET_ATON('127.0.0.0') AND INET_ATON('127.255.255.255')
                                                                        THEN 'このPC'
    WHEN INET_ATON(a.ip) BETWEEN INET_ATON('10.0.0.0')    AND INET_ATON('10.255.255.255')
      OR INET_ATON(a.ip) BETWEEN INET_ATON('172.16.0.0')  AND INET_ATON('172.31.255.255')
      OR INET_ATON(a.ip) BETWEEN INET_ATON('192.168.0.0') AND INET_ATON('192.168.255.255')
      OR LOWER(a.ip) LIKE 'fc%' OR LOWER(a.ip) LIKE 'fd%'                THEN '内部ネットワーク'
    ELSE '外部'
  END                                                                    AS `接続元の種類`,
  COALESCE(a.browser, '不明')                                            AS `ブラウザ`,
  COALESCE(a.os, '不明')                                                 AS `OS`
FROM access_logs a
LEFT JOIN canvas.users u ON u.id = a.user_id
ORDER BY a.id DESC;
