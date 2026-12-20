// Aggregate usage statistics for the admin. Numbers only: no user ids, names, usernames or meetup contents ever leave this file.
import type { Queryable } from "../events/db.ts";
import { addDays, romeDate, startOfRomeDay } from "../events/time.ts";
import { SUBMIT_TYPES } from "../events/typeMap.ts";
import { CITY_NOMINATIVE } from "../events/format.ts";
import type { City } from "../events/types.ts";

export const PERIODS = ["today", "7d", "30d", "all"] as const;
export type Period = (typeof PERIODS)[number];
export const parsePeriod = (s: string | null | undefined): Period | null => (!s ? "7d" : (PERIODS as readonly string[]).includes(s.toLowerCase()) ? (s.toLowerCase() as Period) : null);

export type Top = { key: string; n: number }[];
export type Stats = {
  period: Period; from: string; to: string;
  usersTotal: number | null; usersNew: number | null; usersActive: number | null;
  dau: number | null; wau: number | null; mau: number | null;
  appOpenUsers: number | null;
  meetupsCreated: number | null; invitationsSent: number | null; invitationsAccepted: number | null; acceptanceRate: number | null;
  topCities: Top; topTypes: Top;
  suggestionsSubmitted: number | null; suggestionsApproved: number | null; suggestionsRejected: number | null;
  gateBlocked: number | null; gatePassed: number | null; gateUsed: boolean;
};

export function periodStart(period: Period, now: Date): Date {
  if (period === "all") return new Date(0);
  if (period === "today") return startOfRomeDay(new Date(`${romeDate(now)}T12:00:00Z`));
  return addDays(now, period === "7d" ? -7 : -30);
}

/** A metric whose table does not exist (yet) is null, not a crash: the rest of the report is still useful. */
async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}
const num = async (q: Queryable, sql: string, params: unknown[]) => Number((await q.query(sql, params)).rows[0].n);

export async function computeStats(q: Queryable, period: Period, now: Date = new Date()): Promise<Stats> {
  const from = periodStart(period, now);
  const P = [from, now];
  const distinct = (sinceMs: number) => safe(() => num(q, "SELECT count(DISTINCT tg_user_id)::int AS n FROM usage_events WHERE ts >= $1 AND ts <= $2", [new Date(now.getTime() - sinceMs), now]));
  const ev = (event: string) => safe(() => num(q, "SELECT count(*)::int AS n FROM usage_events WHERE event = $1 AND ts >= $2 AND ts <= $3", [event, ...P]));
  const evUsers = (event: string) => safe(() => num(q, "SELECT count(DISTINCT tg_user_id)::int AS n FROM usage_events WHERE event = $1 AND ts >= $2 AND ts <= $3", [event, ...P]));
  const top = async (col: "city" | "kind"): Promise<Top> =>
    (await safe(async () => (await q.query(`SELECT ${col} AS k, count(*)::int AS n FROM usage_events WHERE event = 'places_list_opened' AND ${col} IS NOT NULL AND ts >= $1 AND ts <= $2 GROUP BY ${col} ORDER BY n DESC, k LIMIT 5`, P)).rows.map((r) => ({ key: String(r.k), n: r.n }))) ) ?? [];

  const [gateBlocked, gatePassed] = [await ev("gate_blocked"), await ev("gate_passed")];
  const invitationsSent = await safe(() => num(q, "SELECT count(*)::int AS n FROM meetup_invitations WHERE created_at >= $1 AND created_at <= $2", P));
  const invitationsAccepted = await safe(() => num(q, "SELECT count(*)::int AS n FROM meetup_invitations WHERE status = 'accepted' AND responded_at >= $1 AND responded_at <= $2", P));
  return {
    period, from: from.toISOString(), to: now.toISOString(),
    usersTotal: await safe(() => num(q, "SELECT count(*)::int AS n FROM (SELECT telegram_id AS t FROM profiles UNION SELECT telegram_id FROM bot_user_prefs UNION SELECT tg_user_id FROM usage_events) u", [])),
    // first seen = the earlier of the profile's creation and the first logged event; bot-only users from before the log are in the total but not in «new»
    usersNew: await safe(() => num(q, "SELECT count(*)::int AS n FROM (SELECT t, min(ts) AS f FROM (SELECT telegram_id AS t, created_at AS ts FROM profiles UNION ALL SELECT tg_user_id, ts FROM usage_events) x GROUP BY t) y WHERE f >= $1 AND f <= $2", P)),
    usersActive: await distinct(now.getTime() - from.getTime()),
    dau: await distinct(86_400_000), wau: await distinct(7 * 86_400_000), mau: await distinct(30 * 86_400_000),
    appOpenUsers: await evUsers("mini_app_open"),
    meetupsCreated: await safe(() => num(q, "SELECT count(*)::int AS n FROM meetups WHERE created_at >= $1 AND created_at <= $2", P)),
    invitationsSent, invitationsAccepted,
    acceptanceRate: invitationsSent && invitationsAccepted !== null ? Math.round((invitationsAccepted / invitationsSent) * 100) : null,
    topCities: await top("city"), topTypes: await top("kind"),
    suggestionsSubmitted: await safe(() => num(q, "SELECT count(*)::int AS n FROM events WHERE submitted_by_telegram_id IS NOT NULL AND submitted_at >= $1 AND submitted_at <= $2", P)),
    suggestionsApproved: await ev("suggestion_approved"), suggestionsRejected: await ev("suggestion_rejected"),
    gateBlocked, gatePassed, gateUsed: (gateBlocked ?? 0) + (gatePassed ?? 0) > 0,
  };
}

const n = (v: number | null) => (v === null ? "н/д" : String(v));
const PERIOD_RU: Record<Period, string> = { today: "сегодня", "7d": "7 дней", "30d": "30 дней", all: "всё время" };
const typeLabel = (k: string) => SUBMIT_TYPES.find((t) => t.id === k)?.label ?? k;
const cityLabel = (k: string) => CITY_NOMINATIVE[k as City] ?? k;

/** One short message: numbers only. */
export function formatStats(s: Stats): string {
  const topLine = (t: Top, label: (k: string) => string) => (t.length ? t.map((x) => `${label(x.key)} ${x.n}`).join(", ") : "пока нет");
  const lines = [
    `📊 Статистика · ${PERIOD_RU[s.period]}`,
    `Пользователи: всего ${n(s.usersTotal)} · новых ${n(s.usersNew)} · активных ${n(s.usersActive)}`,
    `Активность сейчас: сутки ${n(s.dau)} · неделя ${n(s.wau)} · месяц ${n(s.mau)}`,
    `Мини-апп открыли: ${n(s.appOpenUsers)} чел.`,
    `Встречи: создано ${n(s.meetupsCreated)} · приглашений ${n(s.invitationsSent)} · принято ${n(s.invitationsAccepted)}${s.acceptanceRate !== null ? ` (${s.acceptanceRate}%)` : ""}`,
    `Списки мест, города: ${topLine(s.topCities, cityLabel)}`,
    `Списки мест, типы: ${topLine(s.topTypes, typeLabel)}`,
    `Предложения: отправлено ${n(s.suggestionsSubmitted)} · одобрено ${n(s.suggestionsApproved)} · отклонено ${n(s.suggestionsRejected)}`,
  ];
  if (s.gateUsed) lines.push(`Подписка на канал: не пустили ${n(s.gateBlocked)} · прошли ${n(s.gatePassed)}`);
  return lines.join("\n");
}
