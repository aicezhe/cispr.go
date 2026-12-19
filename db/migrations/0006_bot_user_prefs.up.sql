-- 0006 (up): the city a bot user picked last. It is only used to list that city first in /events; nothing is auto-selected.
-- No other personal data. /forget deletes the row.
BEGIN;

CREATE TABLE IF NOT EXISTS bot_user_prefs (
  telegram_id bigint      PRIMARY KEY,
  city        text        NOT NULL CHECK (city IN ('parma', 'milano', 'bologna')),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMIT;
