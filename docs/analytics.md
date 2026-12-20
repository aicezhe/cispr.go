# Usage analytics (admin only)

Aggregate numbers for the admin: how many people use the bot and the Mini App, and what they open. No content, no profiles.

## What is stored
Table `go.usage_events` (migration `0021_usage_events`):

| column | meaning |
|---|---|
| `ts` | when |
| `tg_user_id` | Telegram numeric id (needed to count *distinct* users; never shown) |
| `event` | one of a fixed list (below); anything else is refused by the code |
| `city` | `parma` / `milano` / `bologna`, only for `places_list_opened` |
| `kind` | short code: place type (`cafe`, `club`, …), activity type, or where it happened (`bot`, `app`, `event`, `place`) |

Never stored: message text, names, usernames, event or meetup contents, search queries, payloads. `city` and `kind` accept only `[a-z0-9_]{1,32}`.

Events: `bot_start`, `mini_app_open` (one per Mini App session start), `meetup_created`, `invitation_sent` (bot invitation to a user), `invitation_accepted`, `places_list_opened`, `suggestion_submitted`, `suggestion_approved`, `suggestion_rejected`, `gate_blocked`, `gate_passed`.

Logging is fire-and-forget (`src/analytics/usage.ts`): it never throws, gives up after 2 s, and a failure does not change what the user sees.

## Who can see it
- `/stats [today|7d|30d|all]` in the bot (default `7d`), only for `ADMIN_TELEGRAM_ID`, only in a private chat. Anyone else gets the normal «unknown command» behaviour, no hint. It is registered only in the admin's own command menu.
- `GET /api/admin/stats?period=7d` with Telegram's signed initData in the `x-telegram-init-data` header; the id must equal `ADMIN_TELEGRAM_ID`. Everything else (no header, bad signature, another user) is a plain 404. No UI.
- With `ADMIN_TELEGRAM_ID` empty both are disabled.

The output is counts only: no user, username or meetup is ever listed.

## Metrics and their sources
- Users total: distinct ids in `profiles`, `bot_user_prefs`, `usage_events`.
- New users: first seen (earlier of profile creation and first logged event) inside the period. People who only used the bot before logging started are in the total but cannot be dated, so they are not «new».
- Active users: distinct ids with any logged event in the period; DAU/WAU/MAU = last 24 h / 7 d / 30 d.
- Mini App opens: distinct users with `mini_app_open`.
- Meetups created / invitations sent / accepted: from `meetups`, `meetup_invitations` (full history, not only since logging). Acceptance rate = accepted / sent.
- Top 5 cities and place types: from `places_list_opened` (since logging).
- Suggestions submitted: `events.submitted_at` (full history); approved / rejected: logged events (since logging).
- Gate blocked / passed: logged events, shown only once the gate has produced some.
- A metric whose table is missing shows `н/д`.

Not counted: invitations shared by link through Telegram's share dialog (nothing in our database tells us they were sent).

## Retention
180 days. `scripts/ingest.mjs` (the daily scheduled full run) deletes older rows. Manual: `DELETE FROM go.usage_events WHERE ts < now() - interval '180 days';`

## Operating it
- Apply the migration: `npm run db:migrate` (see `docs/db-rollout.md`).
- Show `/stats` in the admin menu only: `npm run tg:commands -- --admin-only --dry` (preview), then `npm run tg:commands -- --admin-only`. This sets only the admin chat's menu; the public menu, descriptions and menu button are not touched. (Without `--admin-only` the command re-registers everything.)
