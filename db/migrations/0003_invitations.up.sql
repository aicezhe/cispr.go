-- 0003 (up): invitations to a meetup, addressed to real profiles (replaces typing a nickname),
-- plus what we know about whether the bot may write to a profile.

BEGIN;

CREATE TYPE invitation_status AS ENUM ('pending', 'accepted', 'declined');

-- can_receive_bot_messages: the user allowed the bot to write to them (Telegram's requestWriteAccess /
--   allows_write_to_pm), and the bot has not failed to reach them since.
-- bot_unreachable_at: set when a Bot API call proved we cannot message them (blocked / chat not found).
ALTER TABLE profiles
  ADD COLUMN can_receive_bot_messages boolean     NOT NULL DEFAULT false,
  ADD COLUMN bot_unreachable_at       timestamptz;

-- One invitation per (meetup, invitee). A pending invitation does NOT hold a seat: seats are counted
-- from meetup_participants (+ the legacy meetup_invites), so only accepting/joining takes one.
CREATE TABLE meetup_invitations (
  id           uuid              PRIMARY KEY DEFAULT gen_random_uuid(),
  meetup_id    uuid              NOT NULL REFERENCES meetups (id)  ON DELETE CASCADE,
  inviter_id   uuid              NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  invitee_id   uuid              NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  status       invitation_status NOT NULL DEFAULT 'pending',
  created_at   timestamptz       NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CHECK (inviter_id <> invitee_id),
  UNIQUE (meetup_id, invitee_id)   -- also serves lookups by meetup_id
);
-- "Which invitations are waiting for me?"
CREATE INDEX meetup_invitations_invitee_idx ON meetup_invitations (invitee_id, status);

-- meetup_invites (nickname-based, from 0002) is intentionally left untouched: existing reserved seats keep
-- counting and are released as before when their inviter leaves. The app no longer creates new rows in it.

COMMIT;
