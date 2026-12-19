-- 0018 (up): sports sections and clubs as venues (type 'sport').
-- kind_detail university_cus | climbing | run_club | facility | tennis | dance | billiards | bowling | martial_arts | swimming | team | padel | squash | yoga_pilates (null = not known).
-- The lists below keep every value of 0012-0017 (union), so nothing existing is dropped.
BEGIN;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club', 'cafe', 'cinema', 'walk', 'boardgames', 'sport'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN (
  'disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center',
  'coffee_roaster', 'coffee', 'bakery', 'brunch', 'wine_bar', 'cocktail_bar', 'pub', 'aperitivo', 'trattoria', 'restaurant', 'pizzeria',
  'multiplex', 'arthouse', 'cineteca', 'chain',
  'park', 'route', 'viewpoint', 'canal', 'square', 'church',
  'ludopub', 'ludoteca', 'association', 'library', 'shop',
  'university_cus', 'climbing', 'run_club', 'facility', 'tennis', 'dance', 'billiards', 'bowling', 'martial_arts', 'swimming', 'team', 'padel', 'squash', 'yoga_pilates'));
COMMIT;
