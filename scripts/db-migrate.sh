#!/bin/sh
# db/init/*.sql をファイル名順にすべて適用する（docker compose up のたびに migrate サービスが実行）。
# 接続先は DB_HOST（Docker の MySQL なら db、PC の MySQL なら host.docker.internal）。
# アプリと同じユーザー canvas で実行する（canvas と canvas_logs の DB だけを扱える）。
# db/init の SQL は「何度実行しても同じ結果になる」ように書くこと
#   例: CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE VIEW / INSERT IGNORE
set -e

echo "[db-migrate] 接続先: ${DB_HOST}:${DB_PORT}"

# パスワードをコマンドに書くと警告が出るので、設定ファイルで渡す
conf=/tmp/migrate.cnf
cat > "$conf" <<EOF
[client]
host=$DB_HOST
port=$DB_PORT
user=canvas
password=$MYSQL_PASSWORD
default-character-set=utf8mb4
EOF

if ! mysql --defaults-extra-file="$conf" -e "SELECT 1" >/dev/null 2>&1; then
  echo "[db-migrate] MySQL（${DB_HOST}:${DB_PORT}）にユーザー canvas で接続できません"
  if [ "$DB_HOST" = "host.docker.internal" ]; then
    echo "[db-migrate] PC の MySQL が起動しているか、db/setup-local-mysql.sql を実行済みか確認してください"
  fi
  mysql --defaults-extra-file="$conf" -e "SELECT 1" # 元のエラーを表示
  exit 1
fi

for f in /sql/*.sql; do
  [ -e "$f" ] || continue
  echo "[db-migrate] 適用: $(basename "$f")"
  mysql --defaults-extra-file="$conf" < "$f"
done
echo "[db-migrate] 完了"
