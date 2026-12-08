-- ============================================================
-- ユーザーごとの表示設定（設定画面で変更する）
--   language: ja = 日本語 / en = English
--   theme:    light = ライト / dark = ダーク（以前あった system は 08 でライトに変える）
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

-- MySQL には ADD COLUMN IF NOT EXISTS がないので、列があるか確かめてから足す
SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'language');
SET @sql := IF(@has = 0,
  "ALTER TABLE users ADD COLUMN language VARCHAR(5) NOT NULL DEFAULT 'ja' COMMENT '表示言語: ja / en' AFTER role",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'theme');
SET @sql := IF(@has = 0,
  "ALTER TABLE users ADD COLUMN theme VARCHAR(8) NOT NULL DEFAULT 'light' COMMENT 'テーマ: light / dark' AFTER language",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
