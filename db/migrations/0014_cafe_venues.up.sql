-- 0014 (up): cafés, bars and restaurants as venues (type 'cafe'): what kind of place, what you can do there, where the data came from.
BEGIN;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS format      text[] NOT NULL DEFAULT '{}';  -- coffee | breakfast | lunch | dinner | aperitivo | dessert
ALTER TABLE venues ADD COLUMN IF NOT EXISTS price_tier  smallint;                       -- 1..3; null = unknown (never invented)
ALTER TABLE venues ADD COLUMN IF NOT EXISTS source_note text;                           -- where the row came from, e.g. "web research 2026-12-19"
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_price_tier_check;
ALTER TABLE venues ADD CONSTRAINT venues_price_tier_check CHECK (price_tier IS NULL OR price_tier BETWEEN 1 AND 3);
-- cafés suggested through /suggest before this migration were stored as permanent_place: they are cafés
UPDATE venues v SET type = 'cafe' WHERE v.type = 'permanent_place' AND v.suggested_by IS NOT NULL
  AND EXISTS (SELECT 1 FROM events e WHERE e.venue_id = v.id AND e.suggest_kind = 'cafe');
COMMIT;
