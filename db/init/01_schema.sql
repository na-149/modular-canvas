-- 初回起動時（ボリュームが空のとき）だけ実行される
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 開発用デモユーザー（demo / password）。bcrypt ハッシュは bcryptjs と互換
INSERT INTO users (username, email, name, password_hash)
VALUES ('demo', 'demo@example.com', 'Demo User', crypt('password', gen_salt('bf')))
ON CONFLICT DO NOTHING;
