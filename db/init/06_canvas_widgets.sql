-- ============================================================
-- キャンバスに置いたウィジェット（AI チャットで作ったものを「キャンバスに置く」で保存する）
--   widget: ウィジェットの種類と設定（server/src/widgets.js の normalizeWidget の形）
--   state:  使っているうちに変わる中身（メモの文・ToDo の項目・カウンターの値）。なければ NULL
--   x, y:   キャンバスの左上からの位置（px）
--   z:      重なりの順（大きいほど手前）
-- ユーザーを消すと、そのユーザーのウィジェットも消える
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

CREATE TABLE IF NOT EXISTS canvas_widgets (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED    NOT NULL,
  widget     JSON            NOT NULL COMMENT 'ウィジェットの種類と設定',
  state      JSON            NULL     COMMENT 'メモの文・ToDo の項目・カウンターの値など',
  x          INT             NOT NULL DEFAULT 0 COMMENT '左からの位置（px）',
  y          INT             NOT NULL DEFAULT 0 COMMENT '上からの位置（px）',
  z          INT             NOT NULL DEFAULT 0 COMMENT '重なりの順（大きいほど手前）',
  created_at DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  updated_at DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  INDEX idx_canvas_widgets_user (user_id, z),
  CONSTRAINT fk_canvas_widgets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = 'キャンバスに置いたウィジェット';
