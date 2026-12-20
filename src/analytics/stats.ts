// Aggregate usage statistics for the admin. Numbers only: no user ids, names, usernames or meetup contents ever leave this file.
// Every metric is a number (0 when there is nothing or the table is missing): the report never shows "no data".
import type { Queryable } from "../events/db.ts";
import { addDays, romeDate, startOfRomeDay } from "../events/time.ts";
import { SUBMIT_TYPES } from "../events/typeMap.ts";
import { CITY_NOMINATIVE, esc } from "../events/format.ts";
import type { City } from "../events/types.ts";

export const PERIODS = ["today", "7d", "30d", "all"] as const;
export type Period = (typeof PERIODS)[number];
export const parsePeriod = (s: string | null | undefined): Period | null => (!s ? "7d" : (PERIODS as readonly string[]).includes(s.toLowerCase()) ? (s.toLowerCase() as Period) : null);

export type Top = { key: string; n: number }[];
export type Stats = {
  period: Period; from: string; to: string;
  trackedSince: string | null; // earliest usage_events row: metrics read from the log cover the period from here on
  gate: boolean;
  usersTotal: number; usersNew: number; usersActive: number; dau: number; wau: number; mau: number;
  appOpenUsers: number; botTapUsers: number; botMessages: number; botTaps: number;
  meetupCreators: number; meetupsCreated: number; invitationsSent: number; invitationsAccepted: number; acceptanceRate: number;
  topCities: Top; topTypes: Top;
  suggesters: number; suggestedPlaces: number; suggestedEvents: number; approved: number; rejected: number; pending: number;
  gatePassed: number; gateBlocked: number;
};

export function periodStart(period: Period, now: Date): Date {
  if (period === "all") return new Date(0);
  if (period === "today") return startOfRomeDay(new Date(`${romeDate(now)}T12:00:00Z`));
  return addDays(now, period === "7d" ? -7 : -30);
}

/** A metric whose table is missing (or a query that fails) counts as the fallback, not as a crash. */
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try { return await fn(); } catch { return fallback; }
}
const one = async (q: Queryable, sql: string, params: unknown[] = []) => (await q.query(sql, params)).rows[0] ?? {};
const num = async (q: Queryable, sql: string, params: unknown[] = []) => safe(async () => Number((await one(q, sql, params)).n ?? 0), 0);
const has = (q: Queryable, table: string) => safe(async () => (await one(q, "SELECT to_regclass($1) IS NOT NULL AS ok", [table])).ok === true, false);

export async function computeStats(q: Queryable, period: Period, now: Date = new Date(), o: { gate?: boolean } = {}): Promise<Stats> {
  const from = periodStart(period, now);
  const P = [from, now];
  const win = (col: string) => `${col} >= $1 AND ${col} <= $2`;
  const activeSince = (ms: number) => num(q, "SELECT count(DISTINCT tg_user_id)::int AS n FROM usage_events WHERE ts >= $1 AND ts <= $2", [new Date(now.getTime() - ms), now]);
  const ev = (event: string) => num(q, `SELECT count(*)::int AS n FROM usage_events WHERE event = $1 AND ts >= $2 AND ts <= $3`, [event, ...P]);
  const evUsers = (event: string) => num(q, `SELECT count(DISTINCT tg_user_id)::int AS n FROM usage_events WHERE event = $1 AND ts >= $2 AND ts <= $3`, [event, ...P]);
  const top = (col: "city" | "kind") => safe(async () => (await q.query(`SELECT ${col} AS k, count(*)::int AS n FROM usage_events WHERE event = 'places_list_opened' AND ${col} IS NOT NULL AND ${win("ts")} GROUP BY ${col} ORDER BY n DESC, k LIMIT 5`, P)).rows.map((r) => ({ key: String(r.k), n: Number(r.n) })), [] as Top);

  // users: every table that knows a Telegram id; a table that is not there is simply not part of the union
  const [hasProfiles, hasPrefs, hasEvents, hasInv, hasMeetups] = await Promise.all(["profiles", "bot_user_prefs", "events", "meetup_invitations", "meetups"].map((t) => has(q, t)));
  const ids = [hasProfiles && "SELECT telegram_id AS t FROM profiles", hasPrefs && "SELECT telegram_id FROM bot_user_prefs", "SELECT tg_user_id FROM usage_events", hasEvents && "SELECT submitted_by_telegram_id FROM events WHERE submitted_by_telegram_id IS NOT NULL"].filter(Boolean);
  const firsts = [hasProfiles && "SELECT telegram_id AS t, created_at AS ts FROM profiles", "SELECT tg_user_id, ts FROM usage_events"].filter(Boolean);

  const invitationsSent = hasInv ? await num(q, `SELECT count(*)::int AS n FROM meetup_invitations WHERE ${win("created_at")}`, P) : 0;
  const invitationsAccepted = hasInv ? await num(q, `SELECT count(*)::int AS n FROM meetup_invitations WHERE status = 'accepted' AND ${win("responded_at")}`, P) : 0;
  const meetups = hasMeetups ? await safe(async () => await one(q, `SELECT count(*)::int AS n, count(DISTINCT creator_id)::int AS people FROM meetups WHERE ${win("created_at")}`, P), {}) : {};
  const sug = hasEvents
    ? await safe(async () => await one(q, `SELECT count(DISTINCT submitted_by_telegram_id)::int AS people,
        count(*) FILTER (WHERE suggest_kind IS NOT NULL)::int AS places, count(*) FILTER (WHERE suggest_kind IS NULL)::int AS evs,
        count(*) FILTER (WHERE status = 'ok')::int AS approved, count(*) FILTER (WHERE status = 'rejected')::int AS rejected
        FROM events WHERE submitted_by_telegram_id IS NOT NULL AND ${win("submitted_at")}`, P), {})
    : {};
  // the review queue is "right now", not "in the period"
  const pending = hasEvents ? await num(q, "SELECT count(*)::int AS n FROM events WHERE submitted_by_telegram_id IS NOT NULL AND status = 'needs_review'") : 0;

  const tracked = await safe(async () => (await one(q, "SELECT min(ts) AS t FROM usage_events")).t as Date | null, null);
  const sent = invitationsSent;
  return {
    period, from: from.toISOString(), to: now.toISOString(), trackedSince: tracked ? new Date(tracked).toISOString() : null, gate: o.gate === true,
    usersTotal: await num(q, `SELECT count(*)::int AS n FROM (${ids.join(" UNION ")}) u`),
    usersNew: await num(q, `SELECT count(*)::int AS n FROM (SELECT t, min(ts) AS f FROM (${firsts.join(" UNION ALL ")}) x GROUP BY t) y WHERE f >= $1 AND f <= $2`, P),
    usersActive: await activeSince(now.getTime() - from.getTime()), dau: await activeSince(86_400_000), wau: await activeSince(7 * 86_400_000), mau: await activeSince(30 * 86_400_000),
    appOpenUsers: await evUsers("mini_app_open"), botTapUsers: await evUsers("bot_callback"), botMessages: await ev("bot_message"), botTaps: await ev("bot_callback"),
    meetupCreators: Number(meetups.people ?? 0), meetupsCreated: Number(meetups.n ?? 0),
    invitationsSent: sent, invitationsAccepted, acceptanceRate: sent ? Math.round((invitationsAccepted / sent) * 100) : 0,
    topCities: await top("city"), topTypes: await top("kind"),
    suggesters: Number(sug.people ?? 0), suggestedPlaces: Number(sug.places ?? 0), suggestedEvents: Number(sug.evs ?? 0),
    approved: Number(sug.approved ?? 0), rejected: Number(sug.rejected ?? 0), pending,
    gatePassed: await ev("gate_passed"), gateBlocked: await ev("gate_blocked"),
  };
}

/** Button kinds (callback prefixes) by taps, for /stats top. */
export async function computeTop(q: Queryable, period: Period, now: Date = new Date(), limit = 10): Promise<{ period: Period; trackedSince: string | null; from: string; rows: Top }> {
  const from = periodStart(period, now);
  const rows = await safe(async () => (await q.query("SELECT kind AS k, count(*)::int AS n FROM usage_events WHERE event = 'bot_callback' AND kind IS NOT NULL AND ts >= $1 AND ts <= $2 GROUP BY kind ORDER BY n DESC, k LIMIT $3", [from, now, limit])).rows.map((r) => ({ key: String(r.k), n: Number(r.n) })), [] as Top);
  const tracked = await safe(async () => (await one(q, "SELECT min(ts) AS t FROM usage_events")).t as Date | null, null);
  return { period, trackedSince: tracked ? new Date(tracked).toISOString() : null, from: from.toISOString(), rows };
}

// ---- text (Telegram HTML)
const PERIOD_RU: Record<Period, string> = { today: "сегодня", "7d": "7 дней", "30d": "30 дней", all: "всё время" };
const PERIOD_EN: Record<Period, string> = { today: "today", "7d": "7 days", "30d": "30 days", all: "all time" };
const DIVIDER = "──────────────";
const b = (n: number) => `<b>${n}</b>`;
const typeLabel = (k: string) => SUBMIT_TYPES.find((t) => t.id === k)?.label ?? k;
const cityLabel = (k: string) => CITY_NOMINATIVE[k as City] ?? k;
const list = (t: Top, label: (k: string) => string) => (t.length ? t.map((x) => `${esc(label(x.key))} ${b(x.n)}`).join(" · ") : "—");
const section = (title: string, rows: string[]) => [`${title}`, DIVIDER, ...rows].join("\n");
const dateRu = (iso: string) => romeDate(new Date(iso)).split("-").reverse().join(".");

/** "Events tracked since": shown only when the period starts before the log does (or the log is still empty). */
function footnote(trackedSince: string | null, from: string): string | null {
  if (!trackedSince) return "ℹ️ События пока не собираются / Events are not tracked yet";
  if (new Date(from) >= new Date(trackedSince)) return null;
  const d = dateRu(trackedSince);
  return `ℹ️ События собираются с ${d} / Events tracked since ${d}`;
}

/** One short bilingual message (Russian first), HTML. */
export function formatStats(s: Stats): string {
  const blocks = [
    `📊 Статистика · ${PERIOD_RU[s.period]}\n📊 Stats · ${PERIOD_EN[s.period]}`,
    section("👥 Люди / People", [
      `Всего / Total: ${b(s.usersTotal)}`,
      `Новых / New: ${b(s.usersNew)}`,
      `Активных / Active: ${b(s.usersActive)} (сутки ${b(s.dau)} · неделя ${b(s.wau)} · месяц ${b(s.mau)})`,
    ]),
    section("📱 Использование / Usage", [
      `Открыли мини-апп / Opened mini app: ${b(s.appOpenUsers)} чел.`,
      `Нажали кнопки в боте / Tapped bot buttons: ${b(s.botTapUsers)} чел.`,
      `Сообщений боту / Messages to the bot: ${b(s.botMessages)}`,
      `Нажатий кнопок / Button taps: ${b(s.botTaps)}`,
    ]),
    section("🤝 Встречи / Meetups", [
      `Создали встречу / Created a meetup: ${b(s.meetupCreators)} чел. · ${b(s.meetupsCreated)} встреч`,
      `Приглашений / Invitations: ${b(s.invitationsSent)} · принято / accepted ${b(s.invitationsAccepted)} (${s.acceptanceRate}%)`,
    ]),
    section("📍 Места / Places", [`Города / Cities: ${list(s.topCities, cityLabel)}`, `Типы / Types: ${list(s.topTypes, typeLabel)}`]),
    section("💡 Предложения / Suggestions", [
      `Предложили / Suggested: ${b(s.suggesters)} чел. · ${b(s.suggestedPlaces)} мест · ${b(s.suggestedEvents)} событий`,
      `Одобрено / Approved ${b(s.approved)} · Отклонено / Rejected ${b(s.rejected)} · Ждут / Pending ${b(s.pending)}`,
    ]),
  ];
  if (s.gate) blocks.push(section("🔒 Подписка / Channel gate", [`Пропущено / Passed ${b(s.gatePassed)} · Остановлено / Blocked ${b(s.gateBlocked)}`]));
  const note = footnote(s.trackedSince, s.from);
  if (note) blocks.push(note);
  return blocks.join("\n\n");
}

// Friendly names for the callback prefixes the bot uses (anything else is shown as the bare code).
const KIND_NAMES: Record<string, string> = {
  "f:c": "Город / City", "f:d": "День / Day", "f:t": "Тип / Type", "f:g": "Группа мест / Place group", "f:p": "Страница / Page", "f:b": "Назад / Back", "f:new": "Новый поиск / New search",
  "sg:t": "Предложение: тип / Suggest: type", "sg:c": "Предложение: город / Suggest: city", "my:c": "Мои события / My events",
};

export function formatTop(t: Awaited<ReturnType<typeof computeTop>>): string {
  const rows = t.rows.length
    ? t.rows.map((r, i) => `${i + 1}. <code>${esc(r.key)}</code>${KIND_NAMES[r.key] ? ` ${esc(KIND_NAMES[r.key])}` : ""} — ${b(r.n)}`)
    : ["—"];
  const blocks = [`🔘 Кнопки · ${PERIOD_RU[t.period]}\n🔘 Buttons · ${PERIOD_EN[t.period]}`, section("Топ-10 нажатий / Top 10 taps", rows)];
  const note = footnote(t.trackedSince, t.from);
  if (note) blocks.push(note);
  return blocks.join("\n\n");
}
