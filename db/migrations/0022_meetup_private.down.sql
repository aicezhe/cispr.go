-- 0022 (down): drops the flag; private meetups become public again (they show up in the lists).
BEGIN;
ALTER TABLE meetups DROP COLUMN IF EXISTS is_private;
COMMIT;
