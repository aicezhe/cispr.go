# Channel gate: subscribe first

The bot and the Mini App can require a subscription to your Telegram channel. It is **off** until you set `GATE_CHANNEL`.

## Turn it on

1. Make the bot an **administrator of the channel** (channel → Administrators → Add administrator → pick the bot). No special rights are needed, but `getChatMember` only works for an admin bot. Without it every check fails and the gate lets everybody in (see "Failure mode").
2. Set the variables, locally in `.env.local` and in Vercel (Project → Settings → Environment Variables, **Production**):

   | Variable | Meaning |
   |---|---|
   | `GATE_CHANNEL` | the channel, e.g. `@aicezhe`. Empty = the gate is off |
   | `GATE_CHANNEL_URL` | link for the «📣 Подписаться» button. Default `https://t.me/<channel without @>`. Set it for a private channel (`https://t.me/+...`) |
   | `GATE_START_AT` | optional, ISO date-time such as `2027-01-10T00:00:00+01:00`. Before that moment the gate does nothing; empty = active as soon as `GATE_CHANNEL` is set. A value that is not a date keeps the gate off (a typo never locks anyone out) and is logged |
   | `ADMIN_TELEGRAM_ID` | already used by the bot; this person is never gated |

   A private channel: use its numeric id for `GATE_CHANNEL` (`-100...`) and put the invite link into `GATE_CHANNEL_URL`.
3. **Redeploy** in Vercel (Deployments → ⋯ → Redeploy). Environment variables are read at deploy time.
4. Check with an account that is not subscribed: `/start` in the bot shows the message with two buttons; the Mini App shows the same two buttons on a «подпишитесь на канал» screen.

## Turn it off

Empty `GATE_CHANNEL` (or delete it) and redeploy. Nothing else changes: no migration, no data.
To postpone, set `GATE_START_AT` to a later moment.

## How it behaves

- **Bot, private chat:** every message, command and button needs the subscription, `/start` included. A non-subscriber gets one message with [📣 Подписаться] and [✅ Я подписался]. «Я подписался» checks again and edits that same message («подписка не найдена» or «Подписка найдена»), then the normal start screen follows.
- **Bot, groups:** only commands and buttons are gated. A non-subscriber's command gets one short line with [📣 Подписаться], at most once per user per chat per hour; after that the command is ignored silently. Ordinary chat messages are not touched.
- **Mini App:** the session is issued only after Telegram's `initData` signature and `auth_date` are verified (403 otherwise), and the API checks the membership on every request. A non-subscriber gets `403 {"code": "subscribe_required", "url": ...}` and the app shows the subscribe screen with [Подписаться] and [Проверить снова].
- **Not gated:** the channel digest and invitation messages (the bot writes first; the invitee still meets the gate when opening the app).
- **Cache:** a positive answer is remembered for 10 minutes (so someone who unsubscribes is let out within 10 minutes), a negative answer never, so «Я подписался» works immediately.

## Failure mode: fail open

If `getChatMember` fails for any reason other than «user not found» (the bot is not an admin of the channel, Telegram or the network is down, rate limit) the user is **let through** and `ADMIN_TELEGRAM_ID` gets one message per hour with the error text. If you get that message, check step 1.
