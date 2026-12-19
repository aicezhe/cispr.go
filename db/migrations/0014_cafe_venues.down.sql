-- 0014 (down): cafés go back to permanent_place without the extra columns (nothing is deleted).
BEGIN;
UPDATE venues SET type = 'permanent_place', kind_detail = NULL WHERE type = 'cafe';
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_price_tier_check;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN ('disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club'));
ALTER TABLE venues DROP COLUMN IF EXISTS source_note;
ALTER TABLE venues DROP COLUMN IF EXISTS price_tier;
ALTER TABLE venues DROP COLUMN IF EXISTS format;
COMMIT;
