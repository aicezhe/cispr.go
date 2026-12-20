// Usage log: one row per user action, no content. Fire-and-forget: a failure here must never touch the user's flow.
import type { Queryable } from "../events/db.ts";

export const USAGE_EVENTS = [
  "bot_start", "mini_app_open", "meetup_created", "invitation_sent", "invitation_accepted", "places_list_opened",
  "suggestion_submitted", "suggestion_approved", "suggestion_rejected", "gate_blocked", "gate_passed",
  "bot_message", "bot_callback",
] as const;
export type UsageEvent = (typeof USAGE_EVENTS)[number];
export const RETENTION_DAYS = 180;

const SHORT = /^[a-z0-9_]{1,32}$/; // city / kind are short codes (parma, cafe, bot, ...), never free text
const SHORT_KIND = /^[a-z0-9_:]{1,32}$/; // a kind may also be a callback prefix such as "f:g"
const clean = (v: string | null | undefined, re = SHORT) => (v && re.test(v) ? v : null);
// Callers await the log (a serverless function may be stopped right after it answers), so it must not be able to hold a flow up: 2 s at most.
const within = <T>(p: Promise<T>, fallback: T, ms = 2000) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms).unref?.())]);

/** Logs one event. Returns false (and logs nothing) for an unknown event or on any error; never throws. */
export async function logUsage(db: Queryable | null | undefined, tgUserId: number | string, event: string, o: { city?: string | null; kind?: string | null } = {}): Promise<boolean> {
  try {
    if (!db || !(USAGE_EVENTS as readonly string[]).includes(event)) return false;
    const id = Number(tgUserId);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    return await within(db.query("INSERT INTO usage_events (tg_user_id, event, city, kind) VALUES ($1, $2, $3, $4)", [id, event, clean(o.city), clean(o.kind, SHORT_KIND)]).then(() => true), false);
  } catch {
    return false;
  }
}

/** The same for the Mini App, where the user is known by profile id: the Telegram id is looked up inside the INSERT. */
export async function logUsageForProfile(db: Queryable | null | undefined, profileId: string, event: string, o: { city?: string | null; kind?: string | null } = {}): Promise<boolean> {
  try {
    if (!db || !(USAGE_EVENTS as readonly string[]).includes(event)) return false;
    return await within(db.query("INSERT INTO usage_events (tg_user_id, event, city, kind) SELECT telegram_id, $2, $3, $4 FROM profiles WHERE id = $1 AND telegram_id > 0", [profileId, event, clean(o.city), clean(o.kind, SHORT_KIND)]).then((r) => (r.rowCount ?? 0) > 0), false);
  } catch {
    return false;
  }
}

/** Retention: deletes events older than `days` (180). Returns the number of rows removed (0 if the table does not exist yet). */
export async function purgeUsageEvents(db: Queryable, now: Date = new Date(), days = RETENTION_DAYS): Promise<number> {
  try {
    const r = await db.query("DELETE FROM usage_events WHERE ts < $1", [new Date(now.getTime() - days * 86_400_000)]);
    return r.rowCount ?? 0;
  } catch {
    return 0;
  }
}
