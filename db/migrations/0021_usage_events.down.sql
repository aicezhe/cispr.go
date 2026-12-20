-- 0021 (down): drops the usage log (the statistics start again from zero after the next up).
BEGIN;
DROP TABLE IF EXISTS usage_events;
COMMIT;
