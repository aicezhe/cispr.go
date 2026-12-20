-- 0020 (up): catalogue table for trips (the destination typed by the organiser becomes a row, source = 'user') and the places view with it.
BEGIN;

CREATE TABLE activity_trip (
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
  UNIQUE (source, source_id),
  CHECK (min_people <= max_people),
  CHECK (starts_at <= ends_at)
);

CREATE OR REPLACE VIEW places AS
          SELECT 'theater'::activity_type     AS activity_type, id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_theater
UNION ALL SELECT 'walk'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_walk
UNION ALL SELECT 'cinema'::activity_type,      id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_cinema
UNION ALL SELECT 'cafe'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_cafe
UNION ALL SELECT 'sport'::activity_type,       id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_sport
UNION ALL SELECT 'board_games'::activity_type, id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_board_games
UNION ALL SELECT 'club'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_club
UNION ALL SELECT 'trip'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_trip;

COMMIT;
