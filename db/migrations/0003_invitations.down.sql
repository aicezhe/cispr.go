-- 0003 (down): remove invitations and the bot-reachability columns.

BEGIN;

DROP TABLE IF EXISTS meetup_invitations;
ALTER TABLE profiles
  DROP COLUMN IF EXISTS can_receive_bot_messages,
  DROP COLUMN IF EXISTS bot_unreachable_at;
DROP TYPE IF EXISTS invitation_status;

COMMIT;
