-- ============================================================
-- キャンバスのウィジェットの大きさ（ふちをドラッグして変えたもの）
--   w, h: 幅・高さ（px）。NULL なら種類ごとの既定の大きさ（幅は Widgets.tsx の WIDGET_WIDTH、高さは中身に合わせる）
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

-- MySQL には ADD COLUMN IF NOT EXISTS がないので、列があるか確かめてから足す
SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'canvas_widgets' AND COLUMN_NAME = 'w');
SET @sql := IF(@has = 0,
  "ALTER TABLE canvas_widgets ADD COLUMN w INT NULL COMMENT '幅（px）。NULL なら既定' AFTER y",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'canvas_widgets' AND COLUMN_NAME = 'h');
SET @sql := IF(@has = 0,
  "ALTER TABLE canvas_widgets ADD COLUMN h INT NULL COMMENT '高さ（px）。NULL なら中身に合わせる' AFTER w",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
