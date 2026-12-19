-- 0011 (down)
BEGIN;
DROP TABLE IF EXISTS page_cache;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_price_source_kind_check;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_price_by_check;
ALTER TABLE events DROP COLUMN IF EXISTS price_prompt_version;
ALTER TABLE events DROP COLUMN IF EXISTS price_checked_at;
ALTER TABLE events DROP COLUMN IF EXISTS price_source_kind;
ALTER TABLE events DROP COLUMN IF EXISTS price_source_hash;
ALTER TABLE events DROP COLUMN IF EXISTS price_source_url;
ALTER TABLE events DROP COLUMN IF EXISTS price_evidence;
ALTER TABLE events DROP COLUMN IF EXISTS price_by;
COMMIT;
