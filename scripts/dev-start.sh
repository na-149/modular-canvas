#!/bin/sh
# コンテナ起動時の共通処理（frontend / backend）。
# package.json / package-lock.json が前回の install から変わっていれば npm install してから起動する。
# → git pull やブランチ切り替えでパッケージが増減しても、再起動するだけで追従できる。
set -e

STAMP=node_modules/.deps-hash
current=$(cat package.json package-lock.json 2>/dev/null | md5sum | cut -d' ' -f1)

if [ "$current" != "$(cat "$STAMP" 2>/dev/null)" ]; then
  echo "[dev-start] パッケージの変更を検出 → npm install を実行します"
  # ロックファイルが管理されていないブランチでは新しく作らない
  # （作ると未追跡ファイルになり、ロックファイルのあるブランチへ切り替えられなくなる）
  [ -f package-lock.json ] && LOCK="" || LOCK="--package-lock=false"
  npm install --no-audit --no-fund $LOCK
  npm prune --no-audit --no-fund $LOCK # ブランチ切り替えで不要になったパッケージを消す
  echo "$current" > "$STAMP"
else
  echo "[dev-start] パッケージは最新です"
fi

exec "$@"
