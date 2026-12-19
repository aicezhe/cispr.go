-- 0013 (down)
BEGIN;
ALTER TABLE venues DROP COLUMN IF EXISTS suggested_by;
UPDATE events SET price_by = 'manual' WHERE price_by = 'user';
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_price_by_check;
ALTER TABLE events ADD CONSTRAINT events_price_by_check CHECK (price_by IS NULL OR price_by IN ('llm', 'manual', 'source'));
DROP INDEX IF EXISTS events_suggest_idx;
ALTER TABLE events DROP COLUMN IF EXISTS suggest_data;
ALTER TABLE events DROP COLUMN IF EXISTS suggest_kind;
DROP TABLE IF EXISTS suggest_drafts;
COMMIT;
