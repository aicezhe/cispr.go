// Public bot replies: "what is on today / tomorrow / at the weekend in <city>". Reads the database only, never fetches pages.
import type { Queryable } from "./db.ts";
import { dayBlock, deepLink, esc, splitLines, CITY_PREPOSITIONAL, type DigestEvent } from "./format.ts";
import { type Day, type TypeChoice } from "./query.ts";
import type { Button } from "./tg.ts";
import { dayMonth, endOfRomeDay, parseDay as parseRomeDay, romeTime, startOfRomeDay, weekdayShort } from "./time.ts";
import { SUBMIT_TYPES, MEETUP_FALLBACK_TYPES, categoriesForActivity, type ActivityId } from "./typeMap.ts";
import { placeLine, titleOf } from "../lib/meetupText.ts";
import type { Category, City, Env } from "./types.ts";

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
// categories: null = every category ("Все"); [] = none (the type has no events, only meetups).
export async function loadEventsBetween(q: Queryable, city: City, fromKey: string, toKey: string, categories: Category[] | null = null): Promise<DigestEvent[]> {
  if (categories && !categories.length) return [];
  const r = await q.query(
    `SELECT e.id, e.title, e.start_at, e.end_at, e.all_day, e.place_name, e.category, e.price_type, e.price_from, e.price_to, e.price_reduced, e.url, e.description_short, (e.submitted_by_telegram_id IS NOT NULL) AS by_users
     FROM events e JOIN event_sources s ON s.id = e.primary_source_id AND s.status = 'active'
     WHERE e.city = $1 AND e.status = 'ok' AND e.start_at <= $3 AND COALESCE(e.end_at, e.start_at) >= $2 AND ($4::text[] IS NULL OR e.category = ANY($4::text[])) ORDER BY e.start_at`,
    [city, startOfRomeDay(parseRomeDay(fromKey)), endOfRomeDay(parseRomeDay(toKey)), categories],
  );
  return r.rows.map((x) => ({
    id: x.id, title: x.title, startAt: new Date(x.start_at), endAt: x.end_at ? new Date(x.end_at) : null, allDay: x.all_day, placeName: x.place_name,
    category: x.category, priceType: x.price_type, priceFrom: x.price_from === null ? null : Number(x.price_from), priceTo: x.price_to === null ? null : Number(x.price_to), priceReduced: x.price_reduced === null ? null : Number(x.price_reduced), url: x.url, description: x.description_short, byUsers: x.by_users,
  }));
}

// ---- meetups from "Готовые встречи" (the app is Parma-only). Shown for cafe / walk / board games, which have no event category.
const MEETUP_PLACE_TABLE: Partial<Record<ActivityId, string>> = { cafe: "activity_cafe", walk: "activity_walk", board_games: "activity_board_games" };
const MEETUP_EMOJI: Partial<Record<ActivityId, string>> = { cafe: "☕", walk: "🚶", board_games: "🎲" };
export async function meetupLines(q: Queryable, type: ActivityId, fromKey: string, toKey: string, env: Env): Promise<string[]> {
  const table = MEETUP_PLACE_TABLE[type];
  if (!table) return [];
  try {
    const r = await q.query(
      `SELECT m.id, m.title, m.scheduled_at, m.max_people, p.name AS place,
         (SELECT count(*)::int FROM meetup_participants mp WHERE mp.meetup_id = m.id AND mp.status = 'joined') AS taken
       FROM meetups m JOIN ${table} p ON p.id = m.activity_id
       WHERE m.status = 'open' AND m.activity_type = $1 AND m.scheduled_at BETWEEN $2 AND $3 ORDER BY m.scheduled_at LIMIT 8`,
      [type, startOfRomeDay(parseRomeDay(fromKey)), endOfRomeDay(parseRomeDay(toKey))],
    );
    const label = SUBMIT_TYPES.find((t) => t.id === type)!.label;
    return r.rows.map((m) => {
      const link = deepLink(env, `meetup_${m.id}`);
      const title = esc(titleOf(m.title, type));
      return `${MEETUP_EMOJI[type]} ${romeTime(new Date(m.scheduled_at))} · ${link ? `<a href="${link}">${title}</a>` : title}\n   ${esc(placeLine(m.place, label))} · ${m.taken} из ${m.max_people}`;
    });
  } catch {
    return []; // the meetups tables are not there (or not reachable): treat as "no meetups"
  }
}

// ---- text
const at = (key: string) => parseRomeDay(key);
const dayWord = (d: Day) => (d.kind === "weekend" ? "Выходные" : d.kind === "week" ? "Неделя" : d.label === "today" ? "Сегодня" : d.label === "tomorrow" ? "Завтра" : dayMonth(at(d.date)));
const emptyDay = (d: Day) => (d.kind === "weekend" ? "выходные" : d.kind === "week" ? "неделю" : d.label === "today" ? "сегодня" : d.label === "tomorrow" ? "завтра" : dayMonth(at(d.date)));
const dates = (d: Day) => (d.kind === "day" ? [d.date] : d.dates);
const typeName = (t: TypeChoice | null | undefined) => (t && t !== "all" ? SUBMIT_TYPES.find((x) => x.id === t)!.label : null);

export type Answer = { messages: string[]; buttons: Button[][]; empty: boolean };

// Under a result: go back one step (the other two choices are kept), find company in the app, suggest an event when empty.
export function resultButtons(city: City, env: Env, topEventId: string | null, empty = false): Button[][] {
  const rows: Button[][] = [[
    { text: "Другой день", callback_data: "f:b:d" },
    { text: "Другой тип", callback_data: "f:b:t" },
    { text: "Другой город", callback_data: "f:b:c" },
  ]];
  if (empty) rows.push([{ text: "Предложить событие", callback_data: "f:sg" }]);
  const url = deepLink(env, topEventId ? `event_${topEventId}` : `city_${city}`);
  if (url) rows.push([{ text: "Найти компанию", url }]);
  return rows;
}

export async function answerDay(db: Queryable, city: City, day: Day, env: Env, today: string, type: TypeChoice | null = null): Promise<Answer> {
  const ds = dates(day);
  const tn = typeName(type);
  const tail = tn ? ` · ${esc(tn)}` : "";
  if (ds[ds.length - 1] < today) {
    return { messages: ["Эта дата уже прошла."], buttons: resultButtons(city, env, null, false), empty: true };
  }
  const events = await loadEventsBetween(db, city, ds[0], ds[ds.length - 1], type && type !== "all" ? categoriesForActivity(type) : null);
  const seen = new Set<string>(); // an exhibition running all weekend is printed once
  const blocks = ds.map((k) => ({ k, b: dayBlock(events, at(k), seen) }));
  const total = blocks.reduce((n, x) => n + x.b.count, 0);
  if (!total) {
    // cafe / walk / board games: meetups of the app instead of events (Parma only)
    if (type && city === "parma" && MEETUP_FALLBACK_TYPES.includes(type as ActivityId)) {
      const lines = await meetupLines(db, type as ActivityId, ds[0], ds[ds.length - 1], env);
      if (lines.length) {
        const head = `🗓 <b>${esc(dayWord(day))} в ${CITY_PREPOSITIONAL[city]}${tail}</b>\nСобытий в афише нет, но есть встречи от участников:`;
        return { messages: splitLines([head, "", ...lines]), buttons: resultButtons(city, env, null, false), empty: false };
      }
    }
    return { messages: [`На ${esc(emptyDay(day))} в ${CITY_PREPOSITIONAL[city]}${tn ? ` (${esc(tn.toLowerCase())})` : ""} событий в базе нет.`], buttons: resultButtons(city, env, null, true), empty: true };
  }
  const multi = day.kind !== "day";
  const head = `🗓 <b>${esc(dayWord(day))} в ${CITY_PREPOSITIONAL[city]}${tail}${multi ? ` · ${esc(ds.length > 1 ? `${dayMonth(at(ds[0]))} – ${dayMonth(at(ds[ds.length - 1]))}` : dayMonth(at(ds[0])))}` : ""}</b>`;
  const lines = [head];
  for (const { k, b } of blocks) {
    if (day.kind === "week" && !b.count) continue; // a week lists only the days that have something
    lines.push("");
    if (multi) lines.push(`<b>${esc(weekdayShort(at(k)))}, ${esc(dayMonth(at(k)))}</b>`);
    lines.push(...(b.lines.length ? b.lines : [b.count ? "новых событий нет (выставки — выше)" : "событий в базе нет"]));
  }
  const top = blocks.map((x) => x.b.shown[0] ?? x.b.rest[0]).find(Boolean) ?? null;
  return { messages: splitLines(lines), buttons: resultButtons(city, env, top?.id ?? null), empty: false };
}

export const HELP_TEXT =
  "Показываю события в Парме, Милане и Болонье из базы.\n/events — выберите город, день и тип занятия.\nМожно и словами: «что делать в Милане завтра».\n/suggest — предложить событие, /myevents — мои события, /forget — забыть выбранный город.";
