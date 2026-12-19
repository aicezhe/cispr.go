// Public bot replies: "what is on today / tomorrow / at the weekend in <city>". Reads the database only, never fetches pages.
import type { Db, Queryable } from "./db.ts";
import { dayBlock, deepLink, esc, splitLines, CITY_PREPOSITIONAL, type DigestEvent } from "./format.ts";
import { addDays, parseMessage, type Day, type ChatType } from "./query.ts";
import { answerCallback, editMessage, sendMessage, type Button } from "./tg.ts";
import { dayMonth, endOfRomeDay, parseDay as parseRomeDay, romeDate, startOfRomeDay, weekdayShort } from "./time.ts";
import type { City, Env } from "./types.ts";

export const RATE_LIMIT_PER_MINUTE = 10;

// ---- rate limit: a counter per user and minute in app_state, so it holds across serverless instances.
// Above the limit the caller stays silent.
export async function allowQuery(db: Queryable, userId: number, now = new Date()): Promise<boolean> {
  const minute = Math.floor(now.getTime() / 60_000);
  const r = await db.query(
    `INSERT INTO app_state (key, value) VALUES ($1, '1'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = to_jsonb((app_state.value #>> '{}')::int + 1), updated_at = now()
     RETURNING (value #>> '{}')::int AS n`,
    [`rl:${userId}:${minute}`],
  );
  if (r.rows[0].n === 1) await db.query("DELETE FROM app_state WHERE key LIKE 'rl:%' AND updated_at < now() - interval '10 minutes'");
  return r.rows[0].n <= RATE_LIMIT_PER_MINUTE;
}

// ---- data: events with status ok, primary source active, that overlap the requested days (Rome)
export async function loadEventsBetween(q: Queryable, city: City, fromKey: string, toKey: string): Promise<DigestEvent[]> {
  const r = await q.query(
    `SELECT e.id, e.title, e.start_at, e.end_at, e.all_day, e.place_name, e.category, e.price_type, e.price_from, e.price_to, e.price_reduced, e.url, e.description_short, (e.submitted_by_telegram_id IS NOT NULL) AS by_users
     FROM events e JOIN event_sources s ON s.id = e.primary_source_id AND s.status = 'active'
     WHERE e.city = $1 AND e.status = 'ok' AND e.start_at <= $3 AND COALESCE(e.end_at, e.start_at) >= $2 ORDER BY e.start_at`,
    [city, startOfRomeDay(parseRomeDay(fromKey)), endOfRomeDay(parseRomeDay(toKey))],
  );
  return r.rows.map((x) => ({
    id: x.id, title: x.title, startAt: new Date(x.start_at), endAt: x.end_at ? new Date(x.end_at) : null, allDay: x.all_day, placeName: x.place_name,
    category: x.category, priceType: x.price_type, priceFrom: x.price_from === null ? null : Number(x.price_from), priceTo: x.price_to === null ? null : Number(x.price_to), priceReduced: x.price_reduced === null ? null : Number(x.price_reduced), url: x.url, description: x.description_short, byUsers: x.by_users,
  }));
}

// ---- text
const at = (key: string) => parseRomeDay(key);
const dayWord = (d: Day) => (d.kind === "weekend" ? "Выходные" : d.label === "today" ? "Сегодня" : d.label === "tomorrow" ? "Завтра" : dayMonth(at(d.date)));
const emptyDay = (d: Day) => (d.kind === "weekend" ? "выходные" : d.label === "today" ? "сегодня" : d.label === "tomorrow" ? "завтра" : dayMonth(at(d.date)));
const dates = (d: Day) => (d.kind === "weekend" ? d.dates : [d.date]);

export type Answer = { messages: string[]; buttons: Button[][]; empty: boolean };

export function buttonsFor(city: City, env: Env, topEventId: string | null): Button[][] {
  const rows: Button[][] = [[
    { text: "Сегодня", callback_data: `q:${city}:today` },
    { text: "Завтра", callback_data: `q:${city}:tomorrow` },
    { text: "Выходные", callback_data: `q:${city}:weekend` },
  ]];
  const url = deepLink(env, topEventId ? `event_${topEventId}` : `city_${city}`);
  if (url) rows.push([{ text: "Найти компанию", url }]);
  return rows;
}

export async function answerDay(db: Queryable, city: City, day: Day, env: Env, today: string): Promise<Answer> {
  const ds = dates(day);
  if (ds[0] < today) {
    return { messages: ["Эта дата уже прошла."], buttons: buttonsFor(city, env, null), empty: true };
  }
  const events = await loadEventsBetween(db, city, ds[0], ds[ds.length - 1]);
  const seen = new Set<string>(); // an exhibition running all weekend is printed once
  const blocks = ds.map((k) => ({ k, b: dayBlock(events, at(k), seen) }));
  const total = blocks.reduce((n, x) => n + x.b.count, 0);
  if (!total) {
    return { messages: [`На ${esc(emptyDay(day))} в ${CITY_PREPOSITIONAL[city]} событий в базе нет.`], buttons: buttonsFor(city, env, null), empty: true };
  }
  const head = `🗓 <b>${esc(dayWord(day))} в ${CITY_PREPOSITIONAL[city]}${day.kind === "weekend" ? ` · ${esc(ds.map((k) => dayMonth(at(k))).join(" – "))}` : ""}</b>`;
  const lines = [head];
  for (const { k, b } of blocks) {
    lines.push("");
    if (day.kind === "weekend") lines.push(`<b>${esc(weekdayShort(at(k)))}, ${esc(dayMonth(at(k)))}</b>`);
    lines.push(...(b.lines.length ? b.lines : [b.count ? "новых событий нет (выставки — выше)" : "событий в базе нет"]));
  }
  const top = blocks.map((x) => x.b.shown[0] ?? x.b.rest[0]).find(Boolean) ?? null;
  return { messages: splitLines(lines), buttons: buttonsFor(city, env, top?.id ?? null), empty: false };
}

export const HELP_TEXT =
  "Показываю события в Парме, Милане и Болонье из базы.\n/events — сегодня, /tomorrow — завтра, /weekend — выходные.\nМожно добавить город или дату: /events милан 25.12";

type Msg = { chat: { id: number; type: ChatType }; from?: { id: number; is_bot?: boolean }; sender_chat?: unknown; text?: string; message_id?: number };
export type PublicUpdate = {
  message?: Msg;
  callback_query?: { id: string; from: { id: number; is_bot?: boolean }; data?: string; message?: { chat: { id: number }; message_id: number } };
};
type Ctx = { db: Db; env: Env; f?: typeof fetch; now?: Date };

// Returns true if the update was a public query (handled or deliberately ignored).
export async function handlePublic(u: PublicUpdate, c: Ctx): Promise<void> {
  const now = c.now ?? new Date();
  const today = romeDate(now);
  const cb = u.callback_query;
  if (cb) {
    const m = (cb.data ?? "").match(/^q:(parma|milano|bologna):(today|tomorrow|weekend)$/);
    if (!m || cb.from.is_bot) return void (await answerCallback(cb.id, undefined, c.env, c.f));
    if (!(await allowQuery(c.db, cb.from.id, now))) return void (await answerCallback(cb.id, undefined, c.env, c.f)); // silent
    const city = m[1] as City;
    const day: Day = m[2] === "weekend" ? { kind: "weekend", dates: weekendFor(today) } : { kind: "day", date: m[2] === "today" ? today : addDays(today, 1), label: m[2] as "today" | "tomorrow" };
    const a = await answerDay(c.db, city, day, c.env, today);
    await answerCallback(cb.id, undefined, c.env, c.f);
    if (cb.message) {
      await editMessage(cb.message.chat.id, cb.message.message_id, a.messages[0], c.env, c.f, a.messages.length === 1 ? a.buttons : undefined); // "not modified" errors are harmless
      for (let i = 1; i < a.messages.length; i++) await sendMessage(cb.message.chat.id, a.messages[i], i === a.messages.length - 1 ? a.buttons : undefined, c.env, c.f);
    }
    return;
  }

  const m = u.message;
  if (!m?.text || !m.from || m.from.is_bot || m.sender_chat || m.chat.type === "channel") return; // bots and channels are ignored
  const parsed = parseMessage(m.text, { chatType: m.chat.type, botUsername: c.env.BOT_USERNAME, today });
  if (parsed.action === "ignore" || parsed.action === "flow") return; // flows (/suggest, /myevents) are routed by handleUpdate
  if (!(await allowQuery(c.db, m.from.id, now))) return; // silent above 10 a minute
  if (parsed.action === "help") {
    await sendMessage(m.chat.id, esc(HELP_TEXT), buttonsFor("parma", { ...c.env, BOT_USERNAME: undefined }, null), c.env, c.f);
    return;
  }
  const a = await answerDay(c.db, parsed.city, parsed.day, c.env, today);
  for (let i = 0; i < a.messages.length; i++) await sendMessage(m.chat.id, a.messages[i], i === a.messages.length - 1 ? a.buttons : undefined, c.env, c.f);
}

function weekendFor(today: string): string[] {
  const p = parseMessage("/weekend", { chatType: "private", today });
  return p.action === "answer" && p.day.kind === "weekend" ? p.day.dates : [];
}
