-- 0005 (up): venue registry for exhibition tracking. Idempotent.
BEGIN;

CREATE TABLE IF NOT EXISTS venues (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  city             text        NOT NULL CHECK (city IN ('parma', 'milano', 'bologna')),
  name             text        NOT NULL,
  type             text        NOT NULL CHECK (type IN ('museum', 'gallery', 'palace', 'theatre', 'church', 'university_museum')),
  address          text,
  lat              double precision,
  lng              double precision,
  website          text,                 -- null = could not be verified (see notes)
  exhibitions_url  text,
  tickets_url      text,
  ticket_info      text,                 -- copied from the venue's own page, never invented
  parent_venue_id  uuid        REFERENCES venues (id) ON DELETE SET NULL,   -- e.g. Pilotta -> its museums
  source_id        uuid        REFERENCES event_sources (id) ON DELETE SET NULL,
  outside_city     boolean     NOT NULL DEFAULT false,   -- e.g. Magnani-Rocca (province)
  verified_at      timestamptz,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (city, name)
);
CREATE INDEX IF NOT EXISTS venues_parent_idx ON venues (parent_venue_id);

-- Events that belong to a venue (exhibitions found on its page) and where a row came from.
ALTER TABLE events ADD COLUMN IF NOT EXISTS venue_id uuid REFERENCES venues (id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS added_by text NOT NULL DEFAULT 'ingest' CHECK (added_by IN ('ingest', 'seed', 'manual'));
CREATE INDEX IF NOT EXISTS events_venue_idx ON events (venue_id);

COMMIT;
