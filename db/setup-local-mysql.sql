-- ============================================================
-- PC に入れた MySQL を使うための準備（最初の1回だけ、管理者 root で実行する）
--
--   mysql -uroot -p --default-character-set=utf8mb4 < db\setup-local-mysql.sql
--   PowerShell の場合:
--   cmd /c "mysql -uroot -p --default-character-set=utf8mb4 < db\setup-local-mysql.sql"
--
-- アプリ用のユーザー canvas を作り、canvas と canvas_logs の 2 つの DB だけを使えるようにする。
-- Docker からの接続は PC の MySQL には localhost からに見えるので、'canvas'@'localhost' で作る
-- （ネットワークの他の PC からはこのユーザーでログインできない）。
-- パスワードを変えたときは .env の MYSQL_PASSWORD も同じにする。
-- テーブルやデータは docker compose up のときに migrate が作る。
-- ============================================================
CREATE USER IF NOT EXISTS 'canvas'@'localhost' IDENTIFIED BY 'canvas';
GRANT ALL PRIVILEGES ON canvas.*      TO 'canvas'@'localhost';
GRANT ALL PRIVILEGES ON canvas_logs.* TO 'canvas'@'localhost';
SELECT 'canvas ユーザーの準備ができました' AS `結果`;
