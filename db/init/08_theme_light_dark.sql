-- ============================================================
-- テーマから「端末に合わせる」（system）をなくす
--   これまで system だった人はライトにし、新しいアカウントの既定もライトにする
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

UPDATE users SET theme = 'light' WHERE theme NOT IN ('light', 'dark');

ALTER TABLE users
  MODIFY COLUMN theme VARCHAR(8) NOT NULL DEFAULT 'light' COMMENT 'テーマ: light / dark';
