-- ============================================================
-- お気に入りに登録したウィジェット（ウィジェットの見出しの ☆ で登録する）
--   widget:     ウィジェットの種類と設定（server/src/widgets.js の normalizeWidget の形）
--   state:      登録したときの中身（メモの文・ToDo の項目・カウンターの値）。なければ NULL
--   widget_key: widget を決まった形の JSON にしたものの SHA-256。同じウィジェットを二重に登録しないために使う
-- ユーザーを消すと、そのユーザーのお気に入りも消える
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

CREATE TABLE IF NOT EXISTS widget_favorites (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED    NOT NULL,
  widget     JSON            NOT NULL COMMENT 'ウィジェットの種類と設定',
  state      JSON            NULL     COMMENT '登録したときのメモの文・ToDo の項目・カウンターの値など',
  widget_key CHAR(64)        NOT NULL COMMENT 'widget の SHA-256（二重登録を防ぐ）',
  created_at DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  UNIQUE KEY uq_widget_favorites_user_key (user_id, widget_key),
  CONSTRAINT fk_widget_favorites_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = 'お気に入りに登録したウィジェット';
