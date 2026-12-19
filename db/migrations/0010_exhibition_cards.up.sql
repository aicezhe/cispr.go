-- 0010 (up): what an exhibition card needs: weekend price, a price note, the permanent flag, a hand-typed address,
-- and the venue kind 'permanent_place'. Idempotent.
BEGIN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_weekend    numeric(8,2);            -- "в выходные": price on weekends/holidays; price_from = price_to then holds the weekday price
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_note       text;                    -- free note shown after the price ("до 18 лет бесплатно"); typed by hand
ALTER TABLE events ADD COLUMN IF NOT EXISTS permanent        boolean NOT NULL DEFAULT false; -- permanent exposition: never ends, never "до {date}"
ALTER TABLE events ADD COLUMN IF NOT EXISTS address_override text;                    -- only when the venue row has no (or a wrong) address; typed by hand
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_type_check;
ALTER TABLE venues ADD CONSTRAINT venues_type_check CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum', 'permanent_place'));
COMMIT;
