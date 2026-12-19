-- 0007 (up): events suggested by users (Telegram bot /suggest and the Mini App), with moderation and trusted authors.
-- Idempotent: every statement can be re-run.

BEGIN;

ALTER TABLE events ADD COLUMN IF NOT EXISTS submitted_by_telegram_id bigint;
ALTER TABLE events ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
ALTER TABLE events ADD COLUMN IF NOT EXISTS moderation_note text;
CREATE INDEX IF NOT EXISTS events_submitter_idx ON events (submitted_by_telegram_id, submitted_at DESC) WHERE submitted_by_telegram_id IS NOT NULL;

-- events.status: add 'cancelled' (the author withdrew the event). needs_review / ok / rejected are unchanged.
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_status_check;
ALTER TABLE events ADD CONSTRAINT events_status_check CHECK (status IN ('ok', 'needs_review', 'rejected', 'cancelled'));

-- event_sources.kind: add 'manual_suggestion' for the "User submissions" source.
ALTER TABLE event_sources DROP CONSTRAINT IF EXISTS event_sources_kind_check;
ALTER TABLE event_sources ADD CONSTRAINT event_sources_kind_check CHECK (kind IN ('official_venue', 'city_portal', 'press', 'aggregator', 'manual', 'manual_suggestion'));

-- User descriptions may be up to 300 characters (scraped ones stay <= 200 in code).
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_description_short_check;
ALTER TABLE events ADD CONSTRAINT events_description_short_check CHECK (char_length(description_short) <= 300);

CREATE TABLE IF NOT EXISTS event_authors (
  telegram_id    bigint      PRIMARY KEY,
  approved_count int         NOT NULL DEFAULT 0,
  rejected_count int         NOT NULL DEFAULT 0,
  trusted        boolean     NOT NULL DEFAULT false,
  banned         boolean     NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- One always-enabled source per city. Nothing is fetched from it (fetch_method = manual); it only owns the rows.
-- trust_rank 4: any scraped source wins a field conflict.
INSERT INTO event_sources (city, name, kind, fetch_method, trust_rank, status, enabled, terms_checked_at, robots_ok, added_by, notes)
SELECT c, 'User submissions', 'manual_suggestion', 'manual', 4, 'active', true, now(), true, 'seed', 'Events suggested by users; moderated.'
FROM unnest(ARRAY['parma', 'milano', 'bologna']) AS c
ON CONFLICT (city, name) DO NOTHING;

COMMIT;
