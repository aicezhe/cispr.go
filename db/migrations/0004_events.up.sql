-- 0004 (up): events ingestion + daily digest. Idempotent: every statement can be re-run safely.
-- Text + CHECK instead of enum types, so re-running and later edits need no DO-blocks.

BEGIN;

CREATE TABLE IF NOT EXISTS event_sources (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  city             text        NOT NULL CHECK (city IN ('parma', 'milano', 'bologna')),
  name             text        NOT NULL,
  base_url         text,                       -- null = could not be verified
  domain           text,                       -- host without "www.", lower case; one row per domain
  kind             text        NOT NULL CHECK (kind IN ('official_venue', 'city_portal', 'press', 'aggregator', 'manual')),
  fetch_method     text        NOT NULL CHECK (fetch_method IN ('jsonld', 'ical', 'html', 'html_llm', 'rss', 'manual', 'llm_search')),
  fetch_config     jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- adapter parameters (URLs, default place, ...)
  trust_rank       int         NOT NULL CHECK (trust_rank >= 0),  -- 0 = manual admin input, 1 = best source
  status           text        NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'active', 'disabled', 'rejected')),
  enabled          boolean     NOT NULL DEFAULT false,
  terms_checked_at timestamptz,                -- set only by a human; null = never fetched
  robots_ok        boolean,                    -- null = not checked yet / unreadable
  added_at         timestamptz NOT NULL DEFAULT now(),
  added_by         text        NOT NULL DEFAULT 'seed' CHECK (added_by IN ('seed', 'manual', 'discovery')),
  last_run_at      timestamptz,
  last_run_status  text,
  last_error       text,
  events_30d       int         NOT NULL DEFAULT 0,
  notes            text,
  UNIQUE (city, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS event_sources_domain_idx ON event_sources (domain) WHERE domain IS NOT NULL;

CREATE TABLE IF NOT EXISTS ingestion_runs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id   uuid        NOT NULL REFERENCES event_sources (id) ON DELETE CASCADE,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed', 'skipped', 'dry')),
  fetched     int         NOT NULL DEFAULT 0,
  parsed      int         NOT NULL DEFAULT 0,
  inserted    int         NOT NULL DEFAULT 0,
  updated     int         NOT NULL DEFAULT 0,
  rejected    int         NOT NULL DEFAULT 0,
  error       text
);
CREATE INDEX IF NOT EXISTS ingestion_runs_source_idx ON ingestion_runs (source_id, started_at DESC);

-- What a source returned, kept so a parser fix can be replayed. Only the event fields we store, never page text.
CREATE TABLE IF NOT EXISTS raw_events (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id    uuid        NOT NULL REFERENCES event_sources (id) ON DELETE CASCADE,
  run_id       uuid        REFERENCES ingestion_runs (id) ON DELETE SET NULL,
  source_url   text        NOT NULL,
  raw_payload  jsonb       NOT NULL,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  content_hash text        NOT NULL,
  UNIQUE (source_id, source_url, content_hash)   -- re-fetching identical content adds nothing
);

CREATE TABLE IF NOT EXISTS events (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  city              text        NOT NULL CHECK (city IN ('parma', 'milano', 'bologna')),
  title             text        NOT NULL,
  start_at          timestamptz NOT NULL,
  end_at            timestamptz,
  all_day           boolean     NOT NULL DEFAULT false,
  place_name        text        NOT NULL,
  address           text,
  lat               double precision,
  lng               double precision,
  category          text        NOT NULL DEFAULT 'other'
                    CHECK (category IN ('theater', 'music', 'cinema', 'exhibition', 'market', 'sport', 'club', 'family', 'other')),
  price_type        text        NOT NULL DEFAULT 'unknown' CHECK (price_type IN ('free', 'paid', 'unknown')),
  price_from        numeric(8, 2),
  price_to          numeric(8, 2),
  currency          text        NOT NULL DEFAULT 'EUR',
  url               text,
  description_short text        CHECK (char_length(description_short) <= 200),
  status            text        NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'needs_review', 'rejected')),
  fingerprint       text        NOT NULL,
  primary_source_id uuid        REFERENCES event_sources (id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at IS NULL OR end_at >= start_at),
  CHECK (price_to IS NULL OR price_from IS NULL OR price_to >= price_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS events_fingerprint_idx ON events (fingerprint);
CREATE INDEX IF NOT EXISTS events_city_start_idx ON events (city, start_at);

CREATE TABLE IF NOT EXISTS event_source_links (
  event_id   uuid        NOT NULL REFERENCES events (id)        ON DELETE CASCADE,
  source_id  uuid        NOT NULL REFERENCES event_sources (id) ON DELETE CASCADE,
  source_url text        NOT NULL,
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, source_id, source_url)
);
CREATE INDEX IF NOT EXISTS event_source_links_source_idx ON event_source_links (source_id);

CREATE TABLE IF NOT EXISTS digest_posts (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  city       text        NOT NULL CHECK (city IN ('parma', 'milano', 'bologna')),
  post_date  date        NOT NULL,
  chat_id    bigint,
  message_id bigint,
  text       text        NOT NULL,
  status     text        NOT NULL CHECK (status IN ('preview', 'sent', 'skipped', 'failed')),
  sent_at    timestamptz
);
-- A city is published at most once per day, even if the job runs twice.
CREATE UNIQUE INDEX IF NOT EXISTS digest_posts_sent_once_idx ON digest_posts (city, post_date) WHERE status = 'sent';

CREATE TABLE IF NOT EXISTS discovery_runs (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  city               text        NOT NULL CHECK (city IN ('parma', 'milano', 'bologna')),
  window_start       date        NOT NULL,
  window_end         date        NOT NULL,
  ran_at             timestamptz NOT NULL DEFAULT now(),
  found              int         NOT NULL DEFAULT 0,
  verified           int         NOT NULL DEFAULT 0,
  candidates_created int         NOT NULL DEFAULT 0
);

-- Small key/value store that survives restarts (last discovery run, admin dialogs in progress, alerts sent).
CREATE TABLE IF NOT EXISTS app_state (
  key        text        PRIMARY KEY,
  value      jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
