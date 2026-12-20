-- 0021 (up): anonymous usage events for the admin's aggregate statistics (/stats). Only what the other tables cannot tell:
-- who did what and when, never what they wrote. No text, names, usernames or free-form payloads; `event` comes from a fixed list in the code
-- (src/analytics/usage.ts). Kept 180 days (purgeUsageEvents, see docs/analytics.md).
BEGIN;

CREATE TABLE IF NOT EXISTS usage_events (
  id         bigserial   PRIMARY KEY,
  ts         timestamptz NOT NULL DEFAULT now(),
  tg_user_id bigint      NOT NULL,
  event      text        NOT NULL,
  city       text,
  kind       text
);
CREATE INDEX IF NOT EXISTS usage_events_ts_idx ON usage_events (ts);
CREATE INDEX IF NOT EXISTS usage_events_event_ts_idx ON usage_events (event, ts);

COMMIT;
