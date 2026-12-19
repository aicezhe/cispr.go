-- 0004 (down): drop everything 0004 created.
BEGIN;
DROP TABLE IF EXISTS app_state;
DROP TABLE IF EXISTS discovery_runs;
DROP TABLE IF EXISTS digest_posts;
DROP TABLE IF EXISTS event_source_links;
DROP TABLE IF EXISTS events;
DROP TABLE IF EXISTS raw_events;
DROP TABLE IF EXISTS ingestion_runs;
DROP TABLE IF EXISTS event_sources;
COMMIT;
