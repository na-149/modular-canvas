-- ============================================================
-- 友達とチャット（上部バーの「友達」）
--   friendships:     友達申請と友達関係。2 人の組み合わせごとに 1 行
--                    status: pending = 申請中（requester → addressee） / accepted = 友達
--                    user_low・user_high は 2 人の番号の小さい方・大きい方（同じ 2 人の行を 2 つ作らないため）。
--                    自動計算の列にすると、ユーザー削除と連動する外部キーを付けられないので、入れるときに計算する
--   friend_invites:  友達になるための URL（/friend/<code>）。1 人に 1 つ。作り直すと前の URL は使えなくなる
--   direct_messages: 友達どうしの 1 対 1 のメッセージ。read_at は相手が読んだ時刻（未読なら NULL）
-- ユーザーを消すと、そのユーザーの友達関係・招待・メッセージも消える
-- docker compose up のたびに migrate が実行する（何度実行しても同じ結果になる）
-- ============================================================
USE canvas;

CREATE TABLE IF NOT EXISTS friendships (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  requester_id INT UNSIGNED    NOT NULL COMMENT '申請した人',
  addressee_id INT UNSIGNED    NOT NULL COMMENT '申請された人',
  status       ENUM('pending', 'accepted') NOT NULL DEFAULT 'pending' COMMENT 'pending=申請中 / accepted=友達',
  created_at   DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  accepted_at  DATETIME(3)     NULL,
  user_low     INT UNSIGNED    NOT NULL COMMENT '2 人の番号の小さい方（LEAST で入れる）',
  user_high    INT UNSIGNED    NOT NULL COMMENT '2 人の番号の大きい方（GREATEST で入れる）',
  UNIQUE KEY uq_friendships_pair (user_low, user_high),
  INDEX idx_friendships_addressee (addressee_id, status),
  CONSTRAINT fk_friendships_requester FOREIGN KEY (requester_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_friendships_addressee FOREIGN KEY (addressee_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = '友達申請と友達関係';

CREATE TABLE IF NOT EXISTS friend_invites (
  user_id    INT UNSIGNED NOT NULL PRIMARY KEY,
  code       CHAR(22)     NOT NULL COMMENT 'URL に入れるランダムな文字列',
  created_at DATETIME(3)  NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  UNIQUE KEY uq_friend_invites_code (code),
  CONSTRAINT fk_friend_invites_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = '友達になるための URL';

CREATE TABLE IF NOT EXISTS direct_messages (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sender_id    INT UNSIGNED    NOT NULL,
  recipient_id INT UNSIGNED    NOT NULL,
  body         TEXT            NOT NULL COMMENT 'メッセージの文（2000 文字まで）',
  created_at   DATETIME(3)     NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
  read_at      DATETIME(3)     NULL     COMMENT '相手が読んだ時刻（未読なら NULL）',
  INDEX idx_direct_messages_pair (sender_id, recipient_id, id),
  INDEX idx_direct_messages_unread (recipient_id, read_at),
  CONSTRAINT fk_direct_messages_sender FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_direct_messages_recipient FOREIGN KEY (recipient_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  COMMENT = '友達どうしのメッセージ';
