-- ログ用データベース（アプリ本体の canvas とは別 DB）
-- 初回起動時（ボリュームが空のとき）だけ自動実行される。
-- 既存環境に適用する場合: docker compose exec -T db psql -U canvas -d canvas < db/init/02_logs.sql
SELECT 'CREATE DATABASE canvas_logs'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'canvas_logs')\gexec

\connect canvas_logs

-- ログイン履歴（成功・失敗とも 1 試行 1 行）。パスワードは記録しない。
CREATE TABLE IF NOT EXISTS login_logs (
  id             BIGSERIAL PRIMARY KEY,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  success        BOOLEAN     NOT NULL,
  identifier     TEXT,                -- 入力されたユーザー名/メール（小文字化済み）
  user_id        INTEGER,             -- 特定できたユーザーの id（別 DB のため外部キーなし）
  failure_reason TEXT                 -- 失敗時のみ: user_not_found / wrong_password / invalid_request / server_error
    CHECK (failure_reason IN ('user_not_found', 'wrong_password', 'invalid_request', 'server_error')),
  ip             INET,
  user_agent     TEXT,
  CHECK (success = (failure_reason IS NULL))
);

CREATE INDEX IF NOT EXISTS login_logs_occurred_at_idx ON login_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS login_logs_identifier_idx  ON login_logs (identifier, occurred_at DESC);
CREATE INDEX IF NOT EXISTS login_logs_ip_idx          ON login_logs (ip, occurred_at DESC);
