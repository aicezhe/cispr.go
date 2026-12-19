-- 0017 (up): board-game places as venues (type 'boardgames'). kind_detail ludopub | ludoteca | association | library | shop (null = not known).
-- 0014 (cafés), 0015 (cinemas) and 0016 (walks) live on other branches: the lists below already contain their values, so the migrations can be applied in any branch order.
BEGIN;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe', 'cinema', 'walk', 'boardgames'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria',
  'multiplex', 'arthouse', 'cineteca', 'chain',
  'park', 'route', 'viewpoint', 'canal', 'square', 'church',
  'ludopub', 'ludoteca', 'association', 'library', 'shop'));
COMMIT;
