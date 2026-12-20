-- 0019 (down): nothing to undo. PostgreSQL cannot drop an enum value; the unused value 'trip' is harmless.
-- Run 0020 down first: it removes the trip meetups and the table.
SELECT 1;
