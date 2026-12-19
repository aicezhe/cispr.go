-- 0008 (down)
BEGIN;
ALTER TABLE ingestion_runs DROP COLUMN IF EXISTS est_cost_usd;
ALTER TABLE ingestion_runs DROP COLUMN IF EXISTS output_tokens;
ALTER TABLE ingestion_runs DROP COLUMN IF EXISTS input_tokens;
ALTER TABLE ingestion_runs DROP COLUMN IF EXISTS description_calls;
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_description_by_check;
ALTER TABLE events DROP COLUMN IF EXISTS description_prompt_version;
ALTER TABLE events DROP COLUMN IF EXISTS price_reduced;
ALTER TABLE events DROP COLUMN IF EXISTS description_generated_at;
ALTER TABLE events DROP COLUMN IF EXISTS description_by;
ALTER TABLE events DROP COLUMN IF EXISTS description_source_hash;
ALTER TABLE events DROP COLUMN IF EXISTS description_source_url;
ALTER TABLE events DROP COLUMN IF EXISTS description_evidence;
COMMIT;
