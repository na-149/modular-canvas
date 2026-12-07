# Modular Canvas

React + Vite（フロントエンド）、Express（API）、PostgreSQL を Docker Compose でまとめて動かす開発環境です。

## はじめに（最初の1回だけ）

[Docker Desktop](https://www.docker.com/products/docker-desktop/) と Git を入れてから、次を実行します。

```sh
git clone https://github.com/na-149/modular-canvas.git
cd modular-canvas
git config core.hooksPath .githooks   # pull やブランチ切り替えで Docker を自動更新する
cp .env.example .env                  # 必要なら値を変更（なくても動きます）
docker compose up -d --build
```

- アプリ: http://localhost:5173 （開発用アカウント: `demo` / `password`）
- API の疎通確認: http://localhost:3000/api/health
- DB: `localhost:5432`（ユーザー・パスワード・DB 名はすべて `canvas`）

## ふだんの使い方

| やりたいこと | コマンド |
|---|---|
| 起動 | `docker compose up -d` |
| 停止 | `docker compose down` |
| ログを見る | `docker compose logs -f backend` |
| DB を初期状態に戻す | `docker compose down -v` → `docker compose up -d` |

## 最新の状態への自動追従

コードを書き換えると、Docker 側にはすぐ反映されます（ホットリロード）。
`git config core.hooksPath .githooks` を設定しておくと、`git pull` やブランチの切り替えの後にも、変わった内容に応じて自動で更新されます。

| 変わったもの | 自動で行われること |
|---|---|
| `src/`、`server/src/` などのコード | 何もしない（ホットリロードで反映済み） |
| `package.json` / `package-lock.json` | コンテナを再起動し、起動時に `npm install` |
| `db/init/*.sql` | `migrate` を実行して DB を更新 |
| `compose.yaml` / `Dockerfile` / `scripts/` | イメージを作り直して起動し直す |

フックを設定していない場合や、うまく反映されないときは、次の1行で最新の状態になります。

```sh
docker compose up -d --build
```

### DB の SQL を書くときのルール

`db/init/*.sql` は `docker compose up` のたびにファイル名の順で全部実行されます。
何度実行しても同じ結果になるように書いてください。

- `CREATE TABLE IF NOT EXISTS ...`
- `ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...`
- `INSERT ... ON CONFLICT DO NOTHING`

## 開発の進め方

- 機能ごとに `main` からブランチを作ります（例: `feature/login-page`）
- 作業が終わったら GitHub でプルリクエストを作り、`main` に取り込みます
