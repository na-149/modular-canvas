#!/bin/sh
# db/init/*.sql をファイル名順にすべて適用する（docker compose up のたびに migrate サービスが実行）。
# db/init の SQL は「何度実行しても同じ結果になる」ように書くこと
#   例: CREATE TABLE IF NOT EXISTS / ALTER TABLE ... ADD COLUMN IF NOT EXISTS / INSERT ... ON CONFLICT DO NOTHING
set -e

export PGHOST=db PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE="$POSTGRES_DB"
export PGOPTIONS='-c client_min_messages=warning' # 「すでに存在します」等の NOTICE を出さない

for f in /sql/*.sql; do
  [ -e "$f" ] || continue
  echo "[db-migrate] 適用: $(basename "$f")"
  psql -q -v ON_ERROR_STOP=1 -f "$f"
done
echo "[db-migrate] 完了"
