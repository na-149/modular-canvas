-- Docker の MySQL を初めて起動したとき（ボリュームが空のとき）だけ、管理者（root）で実行される。
-- アプリのユーザー canvas（MYSQL_USER で自動作成）に、ログ用 DB の権限も付ける。
-- PC に入れた MySQL を使う場合は、代わりに db/setup-local-mysql.sql を実行する。
GRANT ALL PRIVILEGES ON canvas_logs.* TO 'canvas'@'%';
