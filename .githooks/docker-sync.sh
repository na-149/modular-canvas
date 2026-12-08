#!/bin/sh
# git pull / ブランチ切り替えの後に呼ばれ、変わったファイルに応じて Docker を最新にする。
#   compose.yaml / Dockerfile が変わった → イメージを作り直して起動し直す
#   package.json / package-lock.json が変わった → コンテナを再起動（起動時に npm install される）
#   db/init/*.sql が変わった → migrate を実行して DB を更新
#   それ以外（src など）→ 何もしない（ホットリロードで反映済み）
# Docker が動いていない・コンテナが起動していないときは何もしない。
old=$1
new=$2
[ -n "$old" ] && [ -n "$new" ] && [ "$old" != "$new" ] || exit 0

cd "$(git rev-parse --show-toplevel)" || exit 0
command -v docker >/dev/null 2>&1 || exit 0
[ -n "$(docker compose ps -q 2>/dev/null)" ] || exit 0

changed=$(git diff --name-only "$old" "$new" 2>/dev/null)
[ -n "$changed" ] || exit 0

has() { echo "$changed" | grep -Eq "$1"; }

say() { echo "[docker-sync] $*"; }

if has '^(compose\.yaml|Dockerfile\.dev|server/Dockerfile|scripts/)'; then
  say "Docker の設定が変わったため、作り直して起動します…"
  docker compose up -d --build --remove-orphans
  exit 0
fi

if has '^db/init/'; then
  say "DB の構成が変わったため、migrate を実行します…"
  # -T: 端末（TTY）を使わない。Git Bash（mintty）や git の hook から動かしても止まらないように
  docker compose run --rm -T migrate || say "migrate に失敗しました。docker compose logs migrate を確認してください"
fi

restart=""
has '^package(-lock)?\.json$' && restart="$restart frontend"
has '^server/package(-lock)?\.json$' && restart="$restart backend"
if [ -n "$restart" ]; then
  say "パッケージが変わったため、再起動します:$restart"
  docker compose restart $restart
fi

exit 0
