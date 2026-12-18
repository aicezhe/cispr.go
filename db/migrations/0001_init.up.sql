-- 0001_init (up): profiles, per-activity catalogue tables, meetups, meetup_participants.
-- Target: PostgreSQL 13+ (gen_random_uuid() is built in, no extension needed).

BEGIN;

-- ---------------------------------------------------------------------------
-- Enums (fixed value sets)
-- ---------------------------------------------------------------------------
CREATE TYPE activity_type AS ENUM (
  'theater', 'walk', 'cinema', 'cafe', 'sport', 'board_games', 'club'
);
CREATE TYPE meetup_status AS ENUM ('open', 'full', 'cancelled', 'done');
CREATE TYPE participant_status AS ENUM ('joined', 'left');

-- ---------------------------------------------------------------------------
-- 1. profiles
-- ---------------------------------------------------------------------------
CREATE TABLE profiles (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Taken from Telegram initData AFTER its signature was validated server-side.
  -- UNIQUE already creates the index used for lookups by telegram_id.
  telegram_id   bigint      NOT NULL UNIQUE,
  username      text,       -- Telegram @username, users may not have one
  first_name    text        NOT NULL,
  photo_url     text,
  language_code text,       -- IETF tag from Telegram, e.g. 'ru', 'it'
  bio           text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 2. Activity catalogue: one table per activity_type, named activity_<type>.
--    A row is a place or an event people can go to.
--    Common columns are repeated on purpose (no inheritance, plain tables).
--    starts_at / ends_at NULL = permanent place (cafe, park...), not an event.
--    min_people / max_people NULL = no limit known.
--    (source, source_id) identifies the row in the external system it was
--    imported from, which makes re-imports idempotent.
-- ---------------------------------------------------------------------------
CREATE TABLE activity_theater (
  id           uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text             NOT NULL,
  address      text,
  lat          double precision CHECK (lat BETWEEN -90 AND 90),
  lon          double precision CHECK (lon BETWEEN -180 AND 180),
  website      text,
  starts_at    timestamptz,
  ends_at      timestamptz,
  min_people   int,
  max_people   int,
  source       text             NOT NULL,
  source_id    text             NOT NULL,
  created_at   timestamptz      NOT NULL DEFAULT now(),
  updated_at   timestamptz      NOT NULL DEFAULT now(),
  venue_type   text             NOT NULL CHECK (venue_type IN ('theatre', 'museum', 'exhibition')),
  ticket_price numeric(10, 2)   CHECK (ticket_price >= 0),  -- in EUR, NULL = unknown/free
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE TABLE activity_walk (
  id              uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text             NOT NULL,
  address         text,
  lat             double precision CHECK (lat BETWEEN -90 AND 90),
  lon             double precision CHECK (lon BETWEEN -180 AND 180),
  website         text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  min_people      int,
  max_people      int,
  source          text             NOT NULL,
  source_id       text             NOT NULL,
  created_at      timestamptz      NOT NULL DEFAULT now(),
  updated_at      timestamptz      NOT NULL DEFAULT now(),
  route_length_km numeric(6, 2)    CHECK (route_length_km >= 0),
  is_outdoor      boolean          NOT NULL DEFAULT true,
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE TABLE activity_cinema (
  id         uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text             NOT NULL,  -- the cinema / screening venue
  address    text,
  lat        double precision CHECK (lat BETWEEN -90 AND 90),
  lon        double precision CHECK (lon BETWEEN -180 AND 180),
  website    text,
  starts_at  timestamptz,
  ends_at    timestamptz,
  min_people int,
  max_people int,
  source     text             NOT NULL,
  source_id  text             NOT NULL,
  created_at timestamptz      NOT NULL DEFAULT now(),
  updated_at timestamptz      NOT NULL DEFAULT now(),
  film_title text             NOT NULL,
  language   text             NOT NULL,  -- audio language of the screening, e.g. 'it', 'en'
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE TABLE activity_cafe (
  id          uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text             NOT NULL,
  address     text,
  lat         double precision CHECK (lat BETWEEN -90 AND 90),
  lon         double precision CHECK (lon BETWEEN -180 AND 180),
  website     text,
  starts_at   timestamptz,
  ends_at     timestamptz,
  min_people  int,
  max_people  int,
  source      text             NOT NULL,
  source_id   text             NOT NULL,
  created_at  timestamptz      NOT NULL DEFAULT now(),
  updated_at  timestamptz      NOT NULL DEFAULT now(),
  cuisine     text,
  price_level smallint         CHECK (price_level BETWEEN 1 AND 4),  -- 1 = cheap ... 4 = expensive
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE TABLE activity_sport (
  id         uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text             NOT NULL,
  address    text,
  lat        double precision CHECK (lat BETWEEN -90 AND 90),
  lon        double precision CHECK (lon BETWEEN -180 AND 180),
  website    text,
  starts_at  timestamptz,
  ends_at    timestamptz,
  min_people int,
  max_people int,
  source     text             NOT NULL,
  source_id  text             NOT NULL,
  created_at timestamptz      NOT NULL DEFAULT now(),
  updated_at timestamptz      NOT NULL DEFAULT now(),
  sport_kind text             NOT NULL,  -- free text for now, e.g. 'tennis', 'running'
  level      text,                       -- free text, e.g. 'beginner'
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE TABLE activity_board_games (
  id                 uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text             NOT NULL,
  address            text,
  lat                double precision CHECK (lat BETWEEN -90 AND 90),
  lon                double precision CHECK (lon BETWEEN -180 AND 180),
  website            text,
  starts_at          timestamptz,
  ends_at            timestamptz,
  min_people         int,
  max_people         int,
  source             text             NOT NULL,
  source_id          text             NOT NULL,
  created_at         timestamptz      NOT NULL DEFAULT now(),
  updated_at         timestamptz      NOT NULL DEFAULT now(),
  game_name          text,                         -- NULL = any game / club's choice
  is_bring_your_own  boolean          NOT NULL DEFAULT false,  -- true = participants bring the game
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE TABLE activity_club (
  id          uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text             NOT NULL,
  address     text,
  lat         double precision CHECK (lat BETWEEN -90 AND 90),
  lon         double precision CHECK (lon BETWEEN -180 AND 180),
  website     text,
  starts_at   timestamptz,
  ends_at     timestamptz,
  min_people  int,
  max_people  int,
  source      text             NOT NULL,
  source_id   text             NOT NULL,
  created_at  timestamptz      NOT NULL DEFAULT now(),
  updated_at  timestamptz      NOT NULL DEFAULT now(),
  music_style text,
  entry_price numeric(10, 2)   CHECK (entry_price >= 0),  -- in EUR, NULL = unknown, 0 = free
  age_limit   smallint         CHECK (age_limit >= 0),    -- minimum age, NULL = none
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

-- Event lookups by date on every catalogue table.
CREATE INDEX activity_theater_starts_at_idx      ON activity_theater (starts_at);
CREATE INDEX activity_walk_starts_at_idx         ON activity_walk (starts_at);
CREATE INDEX activity_cinema_starts_at_idx       ON activity_cinema (starts_at);
CREATE INDEX activity_cafe_starts_at_idx         ON activity_cafe (starts_at);
CREATE INDEX activity_sport_starts_at_idx        ON activity_sport (starts_at);
CREATE INDEX activity_board_games_starts_at_idx  ON activity_board_games (starts_at);
CREATE INDEX activity_club_starts_at_idx         ON activity_club (starts_at);

-- ---------------------------------------------------------------------------
-- 3. meetups
-- ---------------------------------------------------------------------------
CREATE TABLE meetups (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id    uuid          NOT NULL REFERENCES profiles (id),
  activity_type activity_type NOT NULL,
  -- Polymorphic reference: id of a row in the table "activity_" || activity_type
  -- (e.g. activity_type = 'cafe' -> activity_cafe.id). There is NO database-level
  -- foreign key, because it would have to point at seven different tables.
  -- The application must check that the row exists when creating a meetup.
  activity_id   uuid          NOT NULL,
  title         text,
  description   text,
  scheduled_at  timestamptz   NOT NULL,
  min_people    int           NOT NULL DEFAULT 2,
  max_people    int           NOT NULL DEFAULT 2,
  status        meetup_status NOT NULL DEFAULT 'open',
  created_at    timestamptz   NOT NULL DEFAULT now(),
  updated_at    timestamptz   NOT NULL DEFAULT now(),
  CHECK (min_people <= max_people)
);

COMMENT ON COLUMN meetups.activity_id IS
  'Row id in table activity_<activity_type>. No DB foreign key (polymorphic); validated in application code.';

-- Feed of open meetups ordered by time.
CREATE INDEX meetups_status_scheduled_at_idx ON meetups (status, scheduled_at);
-- Find meetups for a given place/event.
CREATE INDEX meetups_activity_idx            ON meetups (activity_type, activity_id);

-- ---------------------------------------------------------------------------
-- 4. meetup_participants
--    A row is kept with status = 'left' instead of being deleted, so the
--    history survives. Deleting a meetup or a profile removes its rows.
-- ---------------------------------------------------------------------------
CREATE TABLE meetup_participants (
  meetup_id  uuid               NOT NULL REFERENCES meetups (id)  ON DELETE CASCADE,
  profile_id uuid               NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  status     participant_status NOT NULL DEFAULT 'joined',
  joined_at  timestamptz        NOT NULL DEFAULT now(),
  PRIMARY KEY (meetup_id, profile_id)
);

COMMIT;
