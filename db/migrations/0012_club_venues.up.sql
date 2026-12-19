-- 0012 (up): night clubs as venues. Venue type 'club', what kind of club, Arci membership, other names of the same place.
BEGIN;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS kind_detail  text;                             -- disco | techno | live | arci | jazz | dinner_club | restaurant_disco | cultural_center
ALTER TABLE venues ADD COLUMN IF NOT EXISTS members_only boolean NOT NULL DEFAULT false;   -- Arci circle: members only
ALTER TABLE venues ADD COLUMN IF NOT EXISTS aliases      text[]  NOT NULL DEFAULT '{}';    -- other names of the same place (used to merge duplicates)
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place', 'club'));
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_kind_detail_check;
ALTER TABLE venues ADD CONSTRAINT venues_kind_detail_check CHECK (kind_detail IS NULL OR kind_detail IN ('disco', 'techno', 'live', 'arci', 'jazz', 'dinner_club', 'restaurant_disco', 'cultural_center'));
COMMIT;
