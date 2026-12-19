-- 0007 (down): removes user-submitted events and their bookkeeping. Cancelled events become rejected (the old status set has no 'cancelled').
BEGIN;

DELETE FROM events WHERE submitted_by_telegram_id IS NOT NULL;
UPDATE events SET status = 'rejected' WHERE status = 'cancelled';
DELETE FROM event_sources WHERE kind = 'manual_suggestion';

ALTER TABLE events DROP CONSTRAINT IF EXISTS events_status_check;
ALTER TABLE events ADD CONSTRAINT events_status_check CHECK (status IN ('ok', 'needs_review', 'rejected'));
ALTER TABLE event_sources DROP CONSTRAINT IF EXISTS event_sources_kind_check;
ALTER TABLE event_sources ADD CONSTRAINT event_sources_kind_check CHECK (kind IN ('official_venue', 'city_portal', 'press', 'aggregator', 'manual'));

UPDATE events SET description_short = left(description_short, 200) WHERE char_length(description_short) > 200;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_description_short_check;
ALTER TABLE events ADD CONSTRAINT events_description_short_check CHECK (char_length(description_short) <= 200);

DROP INDEX IF EXISTS events_submitter_idx;
ALTER TABLE events DROP COLUMN IF EXISTS moderation_note;
ALTER TABLE events DROP COLUMN IF EXISTS submitted_at;
ALTER TABLE events DROP COLUMN IF EXISTS submitted_by_telegram_id;
DROP TABLE IF EXISTS event_authors;

COMMIT;
