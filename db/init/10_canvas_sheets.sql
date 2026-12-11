-- ============================================================
-- キャンバスのシート（Excel のシートのように、キャンバスを何枚も持てる。画面の下のタブで切り替える）
--   canvas_sheets:          シート。name は名前、position はタブの並び順
--   canvas_widgets.sheet_id: そのウィジェットが置かれているシート
-- シートを消すと、そのシートのウィジェットも消える。ユーザーを消すと、そのユーザーのシートも消える
-- これまでに置いたウィジェットは、ユーザーごとに 1 枚目のシート「シート1」に入れる
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

CREATE TABLE IF NOT EXISTS canvas_sheets (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED    NOT NULL,
  name       VARCHAR(40)     NOT NULL COMMENT 'シートの名前',
  position   INT             NOT NULL DEFAULT 0 COMMENT 'タブの並び順（小さいほど左）',
  created_at DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  INDEX idx_canvas_sheets_user (user_id, position),
  CONSTRAINT fk_canvas_sheets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = 'キャンバスのシート';

-- MySQL には ADD COLUMN IF NOT EXISTS がないので、列があるか確かめてから足す
SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'canvas_widgets' AND COLUMN_NAME = 'sheet_id');
SET @sql := IF(@has = 0,
  "ALTER TABLE canvas_widgets ADD COLUMN sheet_id BIGINT UNSIGNED NULL COMMENT '置かれているシート' AFTER user_id, ADD INDEX idx_canvas_widgets_sheet (sheet_id, z)",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
             WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'canvas_widgets' AND CONSTRAINT_NAME = 'fk_canvas_widgets_sheet');
SET @sql := IF(@has = 0,
  'ALTER TABLE canvas_widgets ADD CONSTRAINT fk_canvas_widgets_sheet FOREIGN KEY (sheet_id) REFERENCES canvas_sheets (id) ON DELETE CASCADE',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- シートのないユーザーのウィジェットは、1 枚目のシートを作ってそこに入れる
INSERT INTO canvas_sheets (user_id, name, position)
SELECT DISTINCT w.user_id, 'シート1', 0
FROM canvas_widgets w
WHERE w.sheet_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM canvas_sheets s WHERE s.user_id = w.user_id);

UPDATE canvas_widgets w
JOIN (SELECT user_id, MIN(id) AS id FROM canvas_sheets GROUP BY user_id) first_sheet ON first_sheet.user_id = w.user_id
SET w.sheet_id = first_sheet.id
WHERE w.sheet_id IS NULL;
