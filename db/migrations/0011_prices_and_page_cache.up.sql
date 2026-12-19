-- 0011 (up): provenance of event prices (grounded extraction) and a shared cache of cleaned detail pages.
-- price_full/price_reduced/price_weekend/«от»/free/note already exist (0009, 0010): price_from = price_to = full price, price_to NULL = «от», price_type = 'free'.
BEGIN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_by             text;        -- 'llm' | 'manual' | 'source' | NULL (no price)
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_evidence       jsonb;       -- verbatim quotes of the page that support the price
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_source_url     text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_source_hash    text;        -- sha256 of the cleaned page text the price was read from
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_source_kind    text;        -- 'official' | 'ticketing' | 'aggregator' | 'press'
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_checked_at     timestamptz; -- last attempt (also when it failed validation)
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_prompt_version text;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_price_by_check;
ALTER TABLE events ADD CONSTRAINT events_price_by_check CHECK (price_by IS NULL OR price_by IN ('llm', 'manual', 'source'));
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_price_source_kind_check;
ALTER TABLE events ADD CONSTRAINT events_price_source_kind_check CHECK (price_source_kind IS NULL OR price_source_kind IN ('official', 'ticketing', 'aggregator', 'press'));

-- Prices that exist today were typed by hand (seed, admin, authors) or read by a source parser: protect them.
UPDATE events SET price_by = CASE WHEN added_by IN ('seed', 'manual') OR submitted_by_telegram_id IS NOT NULL THEN 'manual' ELSE 'source' END
 WHERE price_type <> 'unknown' AND price_by IS NULL;

CREATE TABLE IF NOT EXISTS page_cache (
  url          text PRIMARY KEY,
  content_hash text        NOT NULL,   -- sha256 of the cleaned text
  text         text        NOT NULL,   -- cleaned main text, at most 6000 characters
  category     text,                   -- the rubric the page itself states, if any
  fetched_at   timestamptz NOT NULL DEFAULT now()
);
COMMIT;
