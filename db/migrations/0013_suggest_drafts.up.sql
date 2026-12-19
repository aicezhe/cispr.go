-- 0013 (up): type-aware /suggest. Drafts (one per user, 24 h), what a suggestion carries, and who suggested a venue.
BEGIN;
CREATE TABLE IF NOT EXISTS suggest_drafts (
  user_id    bigint      PRIMARY KEY,                       -- Telegram id; one open draft per user
  chat_id    bigint      NOT NULL,
  message_id bigint,                                        -- the one message that is edited
  step       text        NOT NULL,                          -- city | type | <field id> | preview | edit
  data       jsonb       NOT NULL DEFAULT '{}'::jsonb,      -- the answers so far, keyed by field id (+ city, type)
  trail      jsonb       NOT NULL DEFAULT '[]'::jsonb,      -- steps already passed, for [Назад]
  editing    boolean     NOT NULL DEFAULT false,            -- true: a field is being changed from the preview
  nudged     boolean     NOT NULL DEFAULT false,            -- the "add a link" reminder was shown once
  cal        text,                                          -- month shown by the date picker (YYYY-MM)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);
CREATE INDEX IF NOT EXISTS suggest_drafts_expires_idx ON suggest_drafts (expires_at);

-- A suggestion is an events row (that is what the moderation queue, /myevents and the author limits already work on):
-- suggest_kind is the app type it was suggested under, suggest_data the typed answers.
ALTER TABLE events ADD COLUMN IF NOT EXISTS suggest_kind text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS suggest_data jsonb;
CREATE INDEX IF NOT EXISTS events_suggest_idx ON events (city, suggest_kind) WHERE suggest_kind IS NOT NULL;
-- price_by may now also be 'user' (typed by the author); the model and the source parsers leave such a price alone.
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_price_by_check;
ALTER TABLE events ADD CONSTRAINT events_price_by_check CHECK (price_by IS NULL OR price_by IN ('llm', 'manual', 'source', 'user'));

ALTER TABLE venues ADD COLUMN IF NOT EXISTS suggested_by bigint;  -- set: the venue came from a user suggestion (shown with «👥 от участников»)
COMMIT;
