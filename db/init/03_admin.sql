-- ============================================================
-- 権限（role）と管理アカウント
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
--
-- role: user = 一般ユーザー / admin = 管理者（/admin の管理画面でログやアカウントを見られる）
-- 開発用の管理アカウント: admin / admin1234
--   パスワードは .env の ADMIN_PASSWORD で変えられる（サーバー起動時に反映）
-- ============================================================
USE canvas;

-- users に role 列を足す（MySQL には ADD COLUMN IF NOT EXISTS がないので、あるか確かめてから）
SET @has_role := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'canvas' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'
);
SET @sql := IF(@has_role = 0,
  "ALTER TABLE users ADD COLUMN role VARCHAR(16) NOT NULL DEFAULT 'user' COMMENT '権限: user=一般 / admin=管理者' AFTER name",
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 開発用の管理アカウント（admin / admin1234）。bcryptjs で作ったハッシュ
INSERT IGNORE INTO users (username, email, name, role, password_hash)
VALUES ('admin', 'admin@example.com', '管理者', 'admin',
        '$2a$10$9ok7UjsL4nPinKyryeVrpObydozBapoPElrauphOiYcZgMN7i/19W');
