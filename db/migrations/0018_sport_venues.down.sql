-- 0018 (down): sport places go back to permanent_place (nothing is deleted); the values of 0012-0017 stay allowed.
BEGIN;
UPDATE venues SET type = 'permanent_place' WHERE type = 'sport';
UPDATE venues SET kind_detail = NULL WHERE kind_detail IN ('university_cus', 'climbing', 'run_club', 'facility', 'tennis', 'dance', 'billiards', 'bowling', 'martial_arts', 'swimming', 'team', 'padel', 'squash', 'yoga_pilates');
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria',
  'multiplex', 'arthouse', 'cineteca', 'chain',
  'park', 'route', 'viewpoint', 'canal', 'square', 'church',
  'ludopub', 'ludoteca', 'association', 'library', 'shop'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe', 'cinema', 'walk', 'boardgames'));
COMMIT;
