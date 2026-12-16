-- ============================================================
-- AI チャットで作ったウィジェットの履歴（上部バーの「履歴」から見返して、もう一度使う）
--   widget:     AI が作ったウィジェットの種類と設定（server/src/widgets.js の normalizeWidget の形）
--   prompt:     そのとき頼んだ文（AI チャットで最後に送った文。長いものは先頭だけ）
--   widget_key: widget を決まった形の JSON にしたものの SHA-256。同じものをもう一度作ったら 1 行のまま新しくする
--   created_at: 作った（最後に作り直した）時刻（UTC）
-- 1 人 100 件まで残し、古いものから消す（server/src/history.js の MAX_HISTORY）
-- ユーザーを消すと、そのユーザーの履歴も消える
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

CREATE TABLE IF NOT EXISTS widget_history (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED    NOT NULL,
  widget     JSON            NOT NULL COMMENT 'AI が作ったウィジェットの種類と設定',
  prompt     VARCHAR(200)    NOT NULL DEFAULT '' COMMENT 'そのとき頼んだ文（先頭だけ）',
  widget_key CHAR(64)        NOT NULL COMMENT 'widget の SHA-256（同じものは 1 行にする）',
  created_at DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  UNIQUE KEY uq_widget_history_user_key (user_id, widget_key),
  KEY idx_widget_history_user_created (user_id, created_at),
  CONSTRAINT fk_widget_history_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = 'AI チャットで作ったウィジェットの履歴';
