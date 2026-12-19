-- 0017 (down): board-game places go back to permanent_place (nothing is deleted); the other branches' values stay allowed.
BEGIN;
UPDATE venues SET type = 'permanent_place' WHERE type = 'boardgames';
UPDATE venues SET kind_detail = NULL WHERE kind_detail IN ('ludopub', 'ludoteca', 'association', 'library', 'shop');
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria',
  'multiplex', 'arthouse', 'cineteca', 'chain',
  'park', 'route', 'viewpoint', 'canal', 'square', 'church'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe', 'cinema', 'walk'));
COMMIT;
