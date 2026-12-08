#!/bin/sh
# db/init/*.sql をファイル名順にすべて適用する（docker compose up のたびに migrate サービスが実行）。
# DB の作成や権限の付与もあるため、管理者（root）で実行する。
# db/init の SQL は「何度実行しても同じ結果になる」ように書くこと
#   例: CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE VIEW / INSERT IGNORE
set -e

# パスワードをコマンドに書くと警告が出るので、設定ファイルで渡す
conf=/tmp/migrate.cnf
cat > "$conf" <<EOF
[client]
host=db
user=root
password=$MYSQL_ROOT_PASSWORD
default-character-set=utf8mb4
EOF

for f in /sql/*.sql; do
  [ -e "$f" ] || continue
  echo "[db-migrate] 適用: $(basename "$f")"
  mysql --defaults-extra-file="$conf" < "$f"
done
echo "[db-migrate] 完了"
