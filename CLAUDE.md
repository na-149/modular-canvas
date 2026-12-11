# modular-canvas（Claude Code 向けの決まり）

ウィジェットを並べるキャンバスのアプリ（卒業研究）。
フロントは React 19 と Vite（`src/`）、バックエンドは Express（`server/`）、DB は MySQL 8.4 で、すべて Docker Compose で動かす。
使い方とセットアップは README.md を見る。

## やりとり

- 返事と報告は日本語で書く。

## Git

- 機能ごとに `main` から `feature/<名前>` ブランチを切ってコミットする。`main` に直接コミットしない。
- まだマージしていないブランチに依存する機能は、そのブランチから切る。そして、どの順でマージすればよいかを伝える。
- 「マージして」と言われたら `main` へ `--no-ff` でマージする。
- push は頼まれたときだけ行う。
- ユーザーが自分で変えたファイル（自分が触っていない変更）はコミットに入れない。

## 秘密の情報

- `.env` は読まない、表示しない、コミットしない。API キー、パスワード、JWT_SECRET が入っている。
- ユーザーの名前やメールアドレスを、外部のサービスへのリクエストに入れない。

## AI 機能

- AI は Google の Gemini API で作る（ユーザーの指定）。キーは `.env` の `GEMINI_API_KEY`。
- 実装は `server/src/chat.js`（会話）と `server/src/widgets.js`（ウィジェットの検証、プロンプト、キャンバスの説明）。

## 開発のしかた

- 起動は `docker compose up -d`。画面は http://localhost:5173（demo / password、管理画面は admin / admin1234）。
- `server/` を変えたら `docker compose restart backend` を実行し、`/api/health` が ok になるまで待つ。
- 型チェックは `npx tsc -b`。終わったら `tsconfig.tsbuildinfo` を消す（コミットしない）。
- DB の変更は `db/init/NN_名前.sql` を新しく足す。何度流しても同じ結果になるように書く（列の追加は information_schema を確かめてから PREPARE で実行する）。`docker compose up` のたびに migrate サービスが全部を流す。
- 次のものは画面とサーバーで同じ値にする。
  - パスワードの決まり: `src/auth/passwordPolicy.ts` と `server/src/passwordPolicy.js`
  - ウィジェットの最小サイズ: `src/components/Canvas/minSize.ts` と `server/src/widgets.js` の `minWidgetSize`
- 画面の文字は `src/i18n/messages.ts` に日本語と英語の両方を書く。
- 機能を足したり変えたりしたら README.md の説明も直す。
