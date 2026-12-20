-- 0019 (up): new activity type 'trip' (a trip to another city, proposed in the Mini App).
-- Only the enum value here: a value added in a transaction cannot be used until it commits, so the table and the view are in 0020.
BEGIN;
ALTER TYPE activity_type ADD VALUE IF NOT EXISTS 'trip';
COMMIT;
