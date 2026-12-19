-- 0009 (up): events.price_reduced ("ridotto" ticket price). It was first added by editing 0008 after some databases had already
-- recorded 0008 as applied, so those databases never got the column. Idempotent: harmless where 0008 already added it.
BEGIN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_reduced numeric(8,2);
COMMIT;
