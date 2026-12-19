-- 0009 (down)
BEGIN;
ALTER TABLE events DROP COLUMN IF EXISTS price_reduced;
COMMIT;
