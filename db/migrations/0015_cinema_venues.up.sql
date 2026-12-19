-- 0015 (up): cinemas as venues (type 'cinema'; kind_detail multiplex | arthouse | cineteca | chain, or null when not known).
-- 0014 is taken by cafes-parma-seed (type 'cafe' + café kinds); both lists below already include the café values so the two migrations
-- can be applied in either branch order without one dropping the other's values.
BEGIN;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe', 'cinema'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria',
  'multiplex', 'arthouse', 'cineteca', 'chain'));
COMMIT;
