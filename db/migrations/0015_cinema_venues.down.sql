-- 0015 (down): cinemas go back to permanent_place (nothing is deleted); the café values stay allowed.
BEGIN;
UPDATE venues SET type = 'permanent_place', kind_detail = NULL WHERE type = 'cinema';
UPDATE venues SET kind_detail = NULL WHERE kind_detail IN ('multiplex', 'arthouse', 'cineteca', 'chain');
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe'));
COMMIT;
