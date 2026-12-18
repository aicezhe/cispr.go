-- 0001_init (down): drops everything created by 0001_init.up.sql, children first.

BEGIN;

DROP TABLE meetup_participants;
DROP TABLE meetups;

DROP TABLE activity_club;
DROP TABLE activity_board_games;
DROP TABLE activity_sport;
DROP TABLE activity_cafe;
DROP TABLE activity_cinema;
DROP TABLE activity_walk;
DROP TABLE activity_theater;

DROP TABLE profiles;

DROP TYPE participant_status;
DROP TYPE meetup_status;
DROP TYPE activity_type;

COMMIT;
