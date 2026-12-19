// Digest job: select from the DB only (never fetches pages), format, preview to admin, publish only when enabled.
import type { Env } from "./types.ts";
import type { Db, Queryable } from "./db.ts";
import { buildDigest, digestButton, eventsForDay, isSameDay, type DigestEvent } from "./format.ts";
import { sendAdmin, sendMessage, type Button } from "./tg.ts";
import { addDays, endOfRomeDay, romeDate, startOfRomeDay } from "./time.ts";
import type { City } from "./types.ts";

export const MIN_DIGEST_EVENTS = 2;
const CHAT_ENV: Record<City, string> = { parma: "DIGEST_CHAT_PARMA", bologna: "DIGEST_CHAT_BOLOGNA", milano: "DIGEST_CHAT_MILANO" };

export async function loadDigestEvents(q: Queryable, city: City, today: Date): Promise<DigestEvent[]> {
  // today .. +3 days covers "today" (incl. running exhibitions) and the Friday weekend block.
  const r = await q.query(
    `SELECT id, title, start_at, end_at, all_day, place_name, category, price_type, price_from, price_to, price_reduced, url, description_short, (submitted_by_telegram_id IS NOT NULL) AS by_users FROM events
     WHERE city = $1 AND status = 'ok' AND start_at <= $3 AND COALESCE(end_at, start_at) >= $2 ORDER BY start_at`,
    [city, startOfRomeDay(today), endOfRomeDay(addDays(today, 3))],
  );
  return r.rows.map((x) => ({
    id: x.id, title: x.title, startAt: new Date(x.start_at), endAt: x.end_at ? new Date(x.end_at) : null, allDay: x.all_day, placeName: x.place_name,
    category: x.category, priceType: x.price_type, priceFrom: x.price_from === null ? null : Number(x.price_from), priceTo: x.price_to === null ? null : Number(x.price_to), priceReduced: x.price_reduced === null ? null : Number(x.price_reduced), url: x.url, description: x.description_short, byUsers: x.by_users,
  }));
}

export type DigestOutcome = { city: City; status: "preview" | "sent" | "skipped" | "failed"; reason?: string; messages: string[]; count: number };

async function record(q: Queryable, city: City, day: string, status: string, text: string, chat: string | null, messageId: number | null) {
  await q.query(
    "INSERT INTO digest_posts (city, post_date, chat_id, message_id, text, status, sent_at) VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $6 = 'sent' THEN now() END)",
    [city, day, chat, messageId, text, status],
  );
}

// mode "preview": DM to the admin only. mode "publish": post to the city chat if DIGEST_POST_ENABLED=true, otherwise just a preview.
export async function runDigest(db: Db, city: City, o: { mode: "preview" | "publish"; now?: Date; env?: Env; fetchImpl?: typeof fetch }): Promise<DigestOutcome> {
  const env = o.env ?? process.env;
  const now = o.now ?? new Date();
  const day = romeDate(now);
  const all = await loadDigestEvents(db, city, now);
  // the minimum counts only same-day events: running exhibitions and multi-day events do not make a digest
  const today = eventsForDay(all, now).filter(isSameDay);
  const digest = buildDigest(city, now, all);
  const text = digest.messages.join("\n\n");
  const out: DigestOutcome = { city, status: "preview", messages: digest.messages, count: today.length };

  if (today.length < MIN_DIGEST_EVENTS) {
    await record(db, city, day, "skipped", text, null, null);
    await sendAdmin(`Дайджест ${city} за ${day} пропущен: событий ${today.length} (нужно минимум ${MIN_DIGEST_EVENTS}).`, undefined, env, o.fetchImpl);
    return { ...out, status: "skipped", reason: `only ${today.length} events` };
  }

  const buttons = digestButton(env, city, digest.topEventId);
  const send = async (chat: string | number, prefix = "") => {
    let last: { ok: boolean; message_id?: number; description?: string } = { ok: true };
    for (let i = 0; i < digest.messages.length; i++) {
      const isLast = i === digest.messages.length - 1;
      const r = await sendMessage(chat, (i === 0 ? prefix : "") + digest.messages[i], isLast ? (buttons as Button[][] | undefined) : undefined, env, o.fetchImpl);
      if (!r.ok) return { ok: false, description: r.description };
      last = { ok: true, message_id: r.result.message_id };
    }
    return last;
  };

  const chat = env[CHAT_ENV[city]];
  const publish = o.mode === "publish" && env.DIGEST_POST_ENABLED === "true" && !!chat;
  if (!publish) {
    const why = o.mode === "publish" ? (env.DIGEST_POST_ENABLED !== "true" ? "DIGEST_POST_ENABLED is not true" : `${CHAT_ENV[city]} is not set`) : "preview";
    const admin = env.ADMIN_TELEGRAM_ID;
    if (!admin) return { ...out, status: "failed", reason: "ADMIN_TELEGRAM_ID is not set" };
    const r = await send(admin, o.mode === "publish" ? `[DRY RUN: ${why}]\n` : "[превью]\n");
    await record(db, city, day, r.ok ? "preview" : "failed", text, admin, r.ok ? (r.message_id ?? null) : null);
    return r.ok ? { ...out, reason: why } : { ...out, status: "failed", reason: r.description };
  }

  const already = await db.query("SELECT 1 FROM digest_posts WHERE city = $1 AND post_date = $2 AND status = 'sent'", [city, day]);
  if (already.rows[0]) return { ...out, status: "skipped", reason: "already sent today" };
  const r = await send(chat!);
  await record(db, city, day, r.ok ? "sent" : "failed", text, chat!, r.ok ? (r.message_id ?? null) : null);
  if (!r.ok) {
    await sendAdmin(`Не удалось опубликовать дайджест ${city}: ${r.description}`, undefined, env, o.fetchImpl);
    return { ...out, status: "failed", reason: r.description };
  }
  return { ...out, status: "sent" };
}
