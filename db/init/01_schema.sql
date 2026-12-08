-- ============================================================
-- アプリ本体のデータベース canvas
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- 時刻はすべて UTC で保存する（表示するときに日本時間へ変換）
-- ============================================================
CREATE DATABASE IF NOT EXISTS canvas
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

USE canvas;

CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(64)   NOT NULL UNIQUE,
  email         VARCHAR(255)  NOT NULL UNIQUE,
  name          VARCHAR(255)  NOT NULL,
  password_hash VARCHAR(255)  NOT NULL,
  created_at    DATETIME(3)   NOT NULL DEFAULT (UTC_TIMESTAMP(3))
);

-- 開発用デモユーザー（demo / password）。bcryptjs で作ったハッシュ
INSERT IGNORE INTO users (username, email, name, password_hash)
VALUES ('demo', 'demo@example.com', 'Demo User',
        '$2a$10$M4WEGXE4fZUNntLwR4lihe0FKjCyNPLAi5/6I9SZgJynYk3MnBHPy');
