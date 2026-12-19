-- 0012 (down): club venues are removed (events that pointed to them lose the link), then the columns and the old type list come back.
BEGIN;
UPDATE events SET venue_id = NULL WHERE venue_id IN (SELECT id FROM venues WHERE type = 'club');
DELETE FROM venues WHERE type = 'club';
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place'));
ALTER TABLE venues DROP COLUMN IF EXISTS aliases;
ALTER TABLE venues DROP COLUMN IF EXISTS members_only;
ALTER TABLE venues DROP COLUMN IF EXISTS kind_detail;
COMMIT;
