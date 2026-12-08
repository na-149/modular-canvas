# Modular Canvas

React + Vite（フロントエンド）、Express（API）、MySQL を Docker Compose でまとめて動かす開発環境です。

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
- 管理画面: http://localhost:5173/admin （管理アカウント: `admin` / `admin1234`）
- アカウント作成: http://localhost:5173/signup （ログイン画面の「アカウントを作成」からも開けます）
  - パスワードは 6 文字以上で、英小文字・英大文字・数字・記号（`@ . , ! ? _ -` など）をそれぞれ1つ以上含める必要があります（半角のみ）
  - 入力欄の下のメーターで安全度（5 段階）が分かります。条件は画面とサーバーの両方で確かめています（`src/auth/passwordPolicy.ts` と `server/src/passwordPolicy.js` は同じ条件にしてください）
- API の疎通確認: http://localhost:3000/api/health
- DB（MySQL 8.4）: `localhost:3307`（ユーザー・パスワード・DB 名はすべて `canvas`。管理者は `root` / `root`）
  - PC に MySQL を入れている場合の 3306 とぶつからないよう、3307 にしています。変えたいときは `.env` の `MYSQL_PORT` を書き換えます
  - 中身を直接見るとき: `docker compose exec db mysql -ucanvas -pcanvas canvas`

## PC に入れた MySQL を使う（任意）

何も設定しなければ Docker の MySQL を使います。
PC に MySQL（8.0 以上）を入れていて、そちらにデータを入れたいときは、次の手順で切り替えます。

1. 管理者（root）で準備用の SQL を1回だけ実行します。アプリ用のユーザー `canvas` が作られ、`canvas` と `canvas_logs` の DB だけを使えるようになります。
   ```sh
   # コマンドプロンプト / Mac・Linux のターミナル
   mysql -uroot -p --default-character-set=utf8mb4 < db/setup-local-mysql.sql

   # PowerShell（< が使えないので cmd に任せる）
   cmd /c "mysql -uroot -p --default-character-set=utf8mb4 < db\setup-local-mysql.sql"
   ```
2. `.env` に次の2行を書きます（`.env.example` の該当行の `#` を外すのでも同じです）。
   ```
   DB_HOST=host.docker.internal
   DB_PORT=3306
   ```
3. `docker compose up -d` を実行すると、テーブルとデモユーザーが PC の MySQL に作られます。

- MySQL Workbench などから見るときは、`localhost:3306` に root か `canvas`（パスワード `canvas`）で接続します
- `canvas` ユーザーは `localhost` からだけログインできます（Docker からの接続も PC の MySQL には `localhost` に見えます）
- Docker の MySQL に戻すときは、`.env` の2行を消して `docker compose up -d` を実行します

## ふだんの使い方

| やりたいこと | コマンド |
|---|---|
| 起動 | `docker compose up -d` |
| 停止 | `docker compose down` |
| ログを見る | `docker compose logs -f backend` |
| DB を初期状態に戻す | `docker compose down -v` → `docker compose up -d` |

## サーバーのログ

`docker compose logs -f backend`（または Docker Desktop の backend → Logs）で、日本語のログが見られます。

```
2026/12/08 09:24:21 [情報] サーバーを起動しました（ポート 3000）
2026/12/08 09:24:21 [情報] データベース（アプリ用: canvas）に接続しました
2026/12/08 09:24:26 [情報] ログイン成功: demo（Demo User） 172.18.0.1 Chrome 131 / Windows
2026/12/08 09:24:26 [注意] ログイン失敗: demo（Demo User） パスワードが違います 172.18.0.1 Chrome 131 / Windows
2026/12/08 09:24:26 [情報] POST /api/auth/login → 401 認証に失敗しました（6ms）
2026/12/08 09:24:37 [エラー] ログイン処理中にエラーが発生しました
    └ 詳細: 接続先のホスト名が見つかりません（ENOTFOUND: getaddrinfo ENOTFOUND db）
```

- 時刻は日本時間です。レベルは **情報**（水色）・**注意**（黄）・**エラー**（赤）の3つです
- `[注意]` と `[エラー]` だけ見たいとき: `docker compose logs backend | grep -E "注意|エラー"`
- `.env` に `DEBUG=1` を書くと、エラーの詳しい発生場所（スタックトレース）も出ます
- `.env` に `NO_COLOR=1` を書くと、色を付けずに出力します
- ログインの記録と、API への GET / POST などの記録（アクセス履歴）は DB にも残ります（見方は [db/README.md](db/README.md)）

## 設定（右上の歯車）

ログイン後の画面の右上にある歯車ボタンを押すと、右から設定パネルが開きます。Esc キーか「×」で閉じます。
ログイン後の画面では、文字は上部のバーにだけ出し、その下のキャンバスには何も表示しません。

| タブ | できること |
|---|---|
| 一般 | 言語（日本語 / English）と画面の明るさ（システムに合わせる / ライト / ダーク）。選ぶとすぐ反映され、アカウントに保存されるので、別の PC でログインしても同じ設定になります。ログイン画面とアカウント作成画面は、この設定に関係なくいつもライトです |
| アカウント | ユーザー名・表示名・メールアドレス・パスワードの変更。**変更する前に、いまのパスワードを入れて本人確認をします** |

- 本人確認が済むと、5 分間だけ変更できます。時間が過ぎたら、もう一度パスワードを入れます
- パスワードを 5 回まちがえると、10 分間は本人確認ができません
- 新しいパスワードにも、アカウント作成のときと同じ決まり（6 文字以上・大文字・小文字・数字・記号）と安全度メーターが使われます
- 管理画面（下）は日本語だけです。言語の設定は、ログイン画面・アカウント作成画面・ログイン後の画面・設定パネルに効きます
- `.env` に `ADMIN_PASSWORD` を書いている場合、管理アカウント `admin` のパスワードをここで変えても、サーバーを起動し直すと `ADMIN_PASSWORD` の値に戻ります

## AI チャット（上部バーの「AI チャット」ボタン）

上部バーの「AI チャット」ボタンを押すと、右側にチャットのパネルが開きます。AI（Google の Gemini）に質問できるほか、「25分のタイマーを作って」のように頼むと、**ウィジェット**を作ってチャットの中に届けます。届いたウィジェットはその場で使えます。

| ウィジェット | 中身 |
|---|---|
| 時計・タイマー・メモ・ToDo・カウンター | アプリに用意してある種類。頼んだ内容に合えば、AI はまずこれを使います |
| AI が作成（電卓など） | 用意した種類に合わないとき、AI が HTML で自由に作ります。外と通信できない隔離された枠の中で動くので、アプリのログイン情報などには触れられません |

Esc・「×」・もう一度ボタンを押すと閉じます。「新しい会話」で最初からやり直せます。会話はサーバーには保存せず、タブを閉じると消えます。

### ウィジェットをキャンバスに置く

チャットの中のウィジェットの下にある「キャンバスに置く」を押すと、ログイン後の画面のキャンバスに置かれます。

- 見出しをドラッグすると動かせます（見出しを選んで矢印キーでも動かせます。Shift を押しながらだと大きく動きます）
- 見出しの「×」でキャンバスから取り除けます
- 置いた場所と、メモの文・ToDo の項目・カウンターの値はアカウントに保存されます（表 `canvas_widgets`、`db/init/06_canvas_widgets.sql`）。別の PC でログインしても同じキャンバスになります。タイマーの残り時間や、AI が作ったウィジェットの中の状態は保存されません
- 1 人が置けるのは 50 個までです

### ウィジェットをお気に入りに登録する

ウィジェットの見出しにある ☆ を押すと、お気に入りに登録されます（チャットの中でもキャンバスの上でも押せます。もう一度押すと外れます）。
登録したときの中身（メモの文・ToDo の項目・カウンターの値）も一緒に残ります。

上部バーの「お気に入り」を押すと一覧が開き、「キャンバスに置く」で何度でも置けます。「登録を外す」で一覧から消せます。

- お気に入りはアカウントに保存されます（表 `widget_favorites`、`db/init/07_widget_favorites.sql`）
- 種類と設定が同じウィジェットは、二重には登録されません
- 1 人が登録できるのは 100 個までです

使うには Gemini API のキーが必要です。

1. [Google AI Studio](https://aistudio.google.com/apikey) でキーを作る
2. `.env` に `GEMINI_API_KEY=作ったキー` を書く（モデルを変えたいときは `GEMINI_MODEL=` も。書かなければ `gemini-3.8-flash`。混み合っているときは自動で `gemini-3.7-flash` → `gemini-3.5-flash` の順に切り替えます）
3. `docker compose up -d` でバックエンドを作り直す（`restart` では .env の変更が反映されません）

キーがないあいだは、送ると「AI チャットはまだ使えるようになっていません」と表示されます。使いすぎを防ぐため、1 人が送れるのは 1 分間に 10 回まで、1 回の文は 4000 文字まで、会話は 40 件までです。

## 管理画面（ログをリアルタイムで見る）

管理アカウント（`admin` / `admin1234`）でログインすると、http://localhost:5173/admin の管理画面が開きます。
一般のアカウントでは開けません（サーバー側でも、呼ばれるたびに DB で権限を確かめています）。

| タブ | 見られるもの |
|---|---|
| リアルタイムログ | 上の「サーバーのログ」と同じ内容が、出たそばから流れます。レベルの絞り込み・検索・一時停止ができます |
| ログイン履歴 | ログインの記録（DB の「ログイン履歴」と同じ内容）。新しいログインがあるとすぐ一番上に追加されます |
| アカウント | 全員のユーザー名・表示名・メール・権限・作成日時・最終ログイン・成功／失敗の回数。「履歴を見る」でその人のログイン履歴に絞り込めます |

- パスワードは画面にも API にも出しません
- リアルタイムログはサーバーのメモリに直近 500 件を持っているだけなので、サーバーを再起動すると消えます（ログイン履歴は DB に残ります）
- **管理アカウントのパスワードは変えてください。** `.env` に `ADMIN_PASSWORD=新しいパスワード` を書いて `docker compose up -d` を実行すると、サーバーの起動時に反映されます。初期値のままだとログに `[注意]` が出ます
- 他の人を管理者にするときは、DB で `UPDATE users SET role = 'admin' WHERE username = 'その人のユーザー名';` を実行します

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

- `CREATE DATABASE IF NOT EXISTS ...` / `CREATE TABLE IF NOT EXISTS ...`
- `CREATE OR REPLACE VIEW ...`
- `INSERT IGNORE INTO ...`
- 時刻は UTC で保存します（`DEFAULT (UTC_TIMESTAMP(3))`）。日本時間で見せたいときは `CONVERT_TZ(列, '+00:00', '+09:00')`

MySQL には `ADD COLUMN IF NOT EXISTS` がありません。あとから列を足すときは、新しいファイル（例: `03_add_xxx.sql`）を作り、
`information_schema.COLUMNS` で列があるか確かめてから `ALTER TABLE` を実行するように書きます。

## 開発の進め方

- 機能ごとに `main` からブランチを作ります（例: `feature/login-page`）
- 作業が終わったら GitHub でプルリクエストを作り、`main` に取り込みます
