-- 0010 (down). A venue of kind 'permanent_place' must be changed first, or restoring the old constraint fails.
BEGIN;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum'));
ALTER TABLE events DROP COLUMN IF EXISTS address_override;
ALTER TABLE events DROP COLUMN IF EXISTS permanent;
ALTER TABLE events DROP COLUMN IF EXISTS price_note;
ALTER TABLE events DROP COLUMN IF EXISTS price_weekend;
COMMIT;
