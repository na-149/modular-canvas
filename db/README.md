# ログイン履歴・アクセス履歴の見方

ログインの記録と、API へのアクセス（GET / POST など）の記録は、データベース `canvas_logs` に保存されています。
どちらも1回ごとに1行ずつ残ります。パスワードは保存していません。

## まず見るもの

| 名前 | 内容 |
|---|---|
| **ログイン履歴** | ログインの1回ごとの記録を、新しい順に日本語で表示します |
| **ログイン集計_日別** | 1日ごとのログインの成功・失敗の回数です |
| **アクセス履歴** | API へのリクエスト（GET / POST など）の1回ごとの記録を、新しい順に表示します |

`login_logs` と `access_logs` はプログラムが書き込む元データなので、ふだんは見なくて大丈夫です。

## 見る方法

### VS Code で見る（おすすめ）

1. Database Client 拡張（`cweijan.vscode-mysql-client2`）で、MySQL として次の内容で新しく接続します
   - ホスト: `localhost`　ポート: `3307`（3306 ではありません）
   - ユーザー: `canvas`　パスワード: `canvas`
   - データベース: `canvas_logs`
2. 一覧の「Views」から **ログイン履歴** を開きます

### コマンドで見る

`modular-canvas` フォルダで実行します。

```sh
# 最新20件
docker compose exec db mysql -ucanvas -pcanvas -t canvas_logs -e "SELECT * FROM ログイン履歴 LIMIT 20"

# 失敗だけ
docker compose exec db mysql -ucanvas -pcanvas -t canvas_logs -e "SELECT * FROM ログイン履歴 WHERE 結果 = '失敗' LIMIT 20"

# 日別の集計
docker compose exec db mysql -ucanvas -pcanvas -t canvas_logs -e "SELECT * FROM ログイン集計_日別"
```

最初に出る `Using a password on the command line interface can be insecure.` は気にしなくて大丈夫です。

PC に入れた MySQL を使っている場合（README の「PC に入れた MySQL を使う」）は、データは PC の MySQL にあります。
`docker compose exec db` の代わりに、PC の `mysql` コマンドか MySQL Workbench で `localhost:3306` に接続して、同じ SQL を実行します。

```sh
mysql -ucanvas -p canvas_logs -e "SELECT * FROM ログイン履歴 LIMIT 20"
```
ログイン履歴の元データ（`login_logs`）の日時は UTC（日本時間の 9 時間前）で保存されています。

## 項目の意味（ログイン履歴）

| 項目 | 意味 |
|---|---|
| 日時（日本時間） | ログインを試した日時 |
| 結果 | 成功 / 失敗 |
| 内容 | 失敗した理由（例: パスワードが違います、ロック中のアカウントです、登録されていないユーザーです） |
| 入力されたID | ログイン画面で入力されたユーザー名またはメールアドレス |
| ユーザー名 | 該当したユーザーの名前（登録されていない場合は －） |
| 接続元IP / 接続元の種類 | どこからアクセスされたか（このPC / 内部ネットワーク / 外部） |
| ブラウザ / OS | 使われたブラウザと OS |

## 項目の意味（アクセス履歴）

| 項目 | 意味 |
|---|---|
| 日時（日本時間） | サーバーが返事をした日時 |
| 方式 | GET（読み取り）/ POST（送信）など |
| URL | 呼ばれた API の URL（`?` 以降の条件も含む） |
| 状態コード / 結果 | 200 = 成功、401 = 認証に失敗、403 = 権限なし、404 = 見つからない、500 番台 = サーバーの不具合 |
| 所要時間（ミリ秒） | サーバーの処理にかかった時間 |
| ユーザー / ユーザー名 | ログイン中の人（ログインしていなければ「（未ログイン）」） |
| 接続元IP / 接続元の種類 / ブラウザ / OS | ログイン履歴と同じ |

記録するのは API（`/api/...`）へのリクエストだけです。画面（`/` や `/admin`）を開いたことは記録されません。

```sh
# 最新20件
docker compose exec db mysql -ucanvas -pcanvas -t canvas_logs -e "SELECT * FROM アクセス履歴 LIMIT 20"

# エラーになったものだけ（400 番台・500 番台）
docker compose exec db mysql -ucanvas -pcanvas -t canvas_logs -e "SELECT * FROM アクセス履歴 WHERE 状態コード >= 400 LIMIT 20"
```

## 注意して見るポイント

- **同じIDの「パスワードが違います」が短時間に何回も続く**：パスワードを総当たりで試されている可能性があります
- **「ロック中のアカウントです」が出ている**：パスワードを 5 回続けて間違えてロックされたアカウントです（`users.locked_at` に日時が入っています）。本人に確かめてから、管理画面の「アカウント」タブで「ロックを解除」を押してください
- **「登録されていないユーザーです」が大量にある**：存在するユーザー名を探られている可能性があります
- **「接続元の種類」が「外部」**：開発中は通常ありません

Docker で動かしている間は、自分の PC からのアクセスも「内部ネットワーク」（172.x.x.x）と表示されます。
