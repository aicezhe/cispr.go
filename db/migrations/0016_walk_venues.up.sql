-- 0016 (up): walking places as venues (type 'walk'). kind_detail park | route | viewpoint | canal | square | church; where to start (nullable);
-- free is true for walks and NULL (unknown) for churches.
-- 0014 (cafés) and 0015 (cinemas) live on other branches: the lists below already contain their values, so the migrations can be applied in any branch order.
BEGIN;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS start_point text;                       -- where the walk starts; null = not given
ALTER TABLE venues ADD COLUMN IF NOT EXISTS free        boolean DEFAULT true;            -- true = free, null = unknown (churches)
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe', 'cinema', 'walk'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria',
  'multiplex', 'arthouse', 'cineteca', 'chain',
  'park', 'route', 'viewpoint', 'canal', 'square', 'church'));
COMMIT;
