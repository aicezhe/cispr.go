-- 0002 (up): invited friends + a unified "places" view.

BEGIN;

-- Friends a participant brings along, identified by Telegram username.
-- They may never have opened the app, so they are not rows in profiles.
-- Each invite reserves one seat in the meetup.
CREATE TABLE meetup_invites (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  meetup_id         uuid        NOT NULL REFERENCES meetups (id)  ON DELETE CASCADE,
  inviter_id        uuid        NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  telegram_username text        NOT NULL CHECK (telegram_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),  -- without "@"
  created_at        timestamptz NOT NULL DEFAULT now()
);
-- One username once per meetup, case-insensitive (this index also serves lookups by meetup_id).
CREATE UNIQUE INDEX meetup_invites_meetup_username_idx ON meetup_invites (meetup_id, lower(telegram_username));

-- All seven activity tables seen through their common columns.
-- Lets a meetup be joined to its place with: JOIN places p ON p.activity_type = m.activity_type AND p.id = m.activity_id
CREATE VIEW places AS
          SELECT 'theater'::activity_type     AS activity_type, id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_theater
UNION ALL SELECT 'walk'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_walk
UNION ALL SELECT 'cinema'::activity_type,      id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_cinema
UNION ALL SELECT 'cafe'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_cafe
UNION ALL SELECT 'sport'::activity_type,       id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_sport
UNION ALL SELECT 'board_games'::activity_type, id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_board_games
UNION ALL SELECT 'club'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_club;

COMMIT;
