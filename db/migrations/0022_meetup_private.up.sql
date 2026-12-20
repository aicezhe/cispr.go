-- 0022 (up): a meetup can be private. Private = not listed in «Готовые встречи» and not announced in the bot;
-- people reach it only through an invitation or a link from a participant.
BEGIN;
ALTER TABLE meetups ADD COLUMN IF NOT EXISTS is_private boolean NOT NULL DEFAULT false;
COMMIT;
