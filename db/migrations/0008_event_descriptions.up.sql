-- 0008 (up): provenance of event descriptions (LLM summaries with evidence) and token/cost logging of the description step.
-- Idempotent: every statement can be re-run.
BEGIN;

ALTER TABLE events ADD COLUMN IF NOT EXISTS description_evidence       jsonb;        -- quotes from the source text that support the summary
ALTER TABLE events ADD COLUMN IF NOT EXISTS description_source_url     text;         -- the page the summary was written from
ALTER TABLE events ADD COLUMN IF NOT EXISTS description_source_hash    text;         -- sha256 of the cleaned page text that was used (re-run only when it changes)
ALTER TABLE events ADD COLUMN IF NOT EXISTS description_by             text;         -- 'llm' | 'manual' | 'user' | null (taken from a source, or none)
ALTER TABLE events ADD COLUMN IF NOT EXISTS description_generated_at   timestamptz;  -- last attempt (also set when validation failed and the description stayed empty)
ALTER TABLE events ADD COLUMN IF NOT EXISTS description_prompt_version text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS price_reduced              numeric(8,2); -- reduced ticket ("ridotto"); price_from = price_to then holds the full price

ALTER TABLE events DROP CONSTRAINT IF EXISTS events_description_by_check;
ALTER TABLE events ADD CONSTRAINT events_description_by_check CHECK (description_by IS NULL OR description_by IN ('llm', 'manual', 'user'));

-- Descriptions typed by users (0007) are protected from now on.
UPDATE events SET description_by = 'user' WHERE submitted_by_telegram_id IS NOT NULL AND description_short IS NOT NULL AND description_by IS NULL;

ALTER TABLE ingestion_runs ADD COLUMN IF NOT EXISTS description_calls int           NOT NULL DEFAULT 0;
ALTER TABLE ingestion_runs ADD COLUMN IF NOT EXISTS input_tokens      int           NOT NULL DEFAULT 0;
ALTER TABLE ingestion_runs ADD COLUMN IF NOT EXISTS output_tokens     int           NOT NULL DEFAULT 0;
ALTER TABLE ingestion_runs ADD COLUMN IF NOT EXISTS est_cost_usd      numeric(10,5) NOT NULL DEFAULT 0;

COMMIT;
