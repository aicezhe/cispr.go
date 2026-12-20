-- 0020 (down): trip meetups (and their participants/invites, by cascade) are deleted, then the table and the old view go.
BEGIN;
DELETE FROM meetups WHERE activity_type = 'trip';
DROP VIEW places;
CREATE VIEW places AS
          SELECT 'theater'::activity_type     AS activity_type, id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_theater
UNION ALL SELECT 'walk'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_walk
UNION ALL SELECT 'cinema'::activity_type,      id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_cinema
UNION ALL SELECT 'cafe'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_cafe
UNION ALL SELECT 'sport'::activity_type,       id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_sport
UNION ALL SELECT 'board_games'::activity_type, id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_board_games
UNION ALL SELECT 'club'::activity_type,        id, name, address, lat, lon, website, starts_at, ends_at, min_people, max_people, source FROM activity_club;
DROP TABLE activity_trip;
COMMIT;
