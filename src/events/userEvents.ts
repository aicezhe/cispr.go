// User-submitted events: one server function for submitting (bot and Mini App), moderation, and author self-service.
// Statuses: needs_review -> ok | rejected; ok -> rejected (hide) | cancelled; needs_review -> cancelled.
// Public code paths (digest, bot queries) only ever read status = 'ok'.
import { logUsage } from "../analytics/usage.ts";
import { inTx, type Db, type Queryable } from "./db.ts";
import { esc } from "./format.ts";
import { materialize, dematerialize, isExhibitionKind } from "./placeMaterialize.ts";
import { previewHtml } from "./placePreview.ts";
import { placeCard } from "../suggest/card.ts";
import { normalizeItem } from "./normalize.ts";
import { fingerprint } from "./text.ts";
import { addDays, dayMonth, endOfRomeDay, romeTime } from "./time.ts";
import { sendMessage, type Button } from "./tg.ts";
import { categoryForActivity } from "./typeMap.ts";
import { MAX_DAYS_AHEAD, validateSubmission, type Submission } from "./submitValidate.ts";
import type { City, Env, NormEvent } from "./types.ts";

export const USER_SOURCE_NAME = "User submissions";
export const LIMIT_PER_DAY = 3;
export const LIMIT_PER_WEEK = 10;
export const TRUST_AFTER = 3;
export const BY_USERS_MARK = "👥 от участников";

export type Ctx = { env: Env; f?: typeof fetch; now?: Date };
export type SubmitResult =
  | { ok: true; id: string; status: "needs_review" | "ok" }
  | { ok: false; code: "invalid" | "banned" | "limit" | "duplicate" | "not_found" | "not_editable"; error: string };

// ---- helpers
export async function userSourceId(q: Queryable, city: City): Promise<string> {
  await q.query(
    `INSERT INTO event_sources (city, name, kind, fetch_method, trust_rank, status, enabled, terms_checked_at, robots_ok, added_by)
     VALUES ($1, $2, 'manual_suggestion', 'manual', 4, 'active', true, now(), true, 'seed') ON CONFLICT (city, name) DO NOTHING`,
    [city, USER_SOURCE_NAME],
  );
  return (await q.query("SELECT id FROM event_sources WHERE city = $1 AND name = $2", [city, USER_SOURCE_NAME])).rows[0].id;
}

export type Author = { telegram_id: number; approved_count: number; rejected_count: number; trusted: boolean; banned: boolean };
export async function getAuthor(q: Queryable, telegramId: number): Promise<Author> {
  await q.query("INSERT INTO event_authors (telegram_id) VALUES ($1) ON CONFLICT DO NOTHING", [telegramId]);
  const a = (await q.query("SELECT * FROM event_authors WHERE telegram_id = $1", [telegramId])).rows[0];
  return { ...a, telegram_id: Number(a.telegram_id) };
}

function toNorm(s: Submission, now: Date): { ok: true; event: NormEvent } | { ok: false; error: string } {
  const priceText = s.price === null ? null : s.price.kind === "free" ? "бесплатно" : `€${s.price.amount}`;
  const v = normalizeItem(
    { title: s.title, start: s.time ? `${s.date}T${s.time}` : s.date, place: s.place, priceText, url: s.link, sourceUrl: "user", timeInText: s.time ? true : undefined },
    { city: s.city, domain: null, fetchMethod: "manual" },
    { from: now, to: endOfRomeDay(addDays(now, MAX_DAYS_AHEAD)) },
    now,
  );
  if (!v.ok) return { ok: false, error: v.reason === "event is in the past" ? "Это время уже прошло" : `Не получилось разобрать событие (${v.reason})` };
  const e = v.event;
  // The user's own words are kept (<= 300); the type drives the category, never the title or the place.
  // The price comes straight from the validated fields (free text like "бесплатно" is not parsed by the Italian price rules).
  const price = s.price === null ? { priceType: "unknown" as const, priceFrom: null, priceTo: null } : s.price.kind === "free" ? { priceType: "free" as const, priceFrom: null, priceTo: null } : { priceType: "paid" as const, priceFrom: s.price.amount, priceTo: s.price.amount };
  return { ok: true, event: { ...e, ...price, category: categoryForActivity(s.type), descriptionShort: s.description } };
}

export const dm = (telegramId: number | string, text: string, ctx: Ctx, buttons?: Button[][]) =>
  sendMessage(telegramId, text, buttons, ctx.env, ctx.f).catch(() => null); // a closed DM is ignored on purpose

// ---- the admin card
type CardRow = {
  id: string; title: string; city: City; start_at: Date; all_day: boolean; place_name: string; category: string; price_type: string; price_from: string | null;
  url: string | null; description_short: string | null; submitted_by_telegram_id: string | number; status: string;
  approved_count?: number; rejected_count?: number; trusted?: boolean;
  address?: string | null; end_at?: Date | null; suggest_kind?: string | null; suggest_data?: Record<string, unknown> | null;
};
const CITY_RU: Record<City, string> = { parma: "Парма", milano: "Милан", bologna: "Болонья" };
export const priceText = (r: { price_type: string; price_from: string | null }) =>
  r.price_type === "free" ? "бесплатно" : r.price_type === "paid" && r.price_from !== null ? `€${Number(r.price_from)}` : "цена не указана";
const when = (r: { start_at: Date; all_day: boolean }) => `${dayMonth(new Date(r.start_at))}${r.all_day ? "" : " " + romeTime(new Date(r.start_at))}`;
const safeLink = (u: string | null) => (u && /^https:\/\//.test(u) ? `<a href="${esc(u).replace(/"/g, "&quot;")}">ссылка</a>` : null);

export function cardText(r: CardRow, head = "🆕 Событие от участника"): string {
  if (r.suggest_kind && r.suggest_data) return placeCardText(r, head);
  return [
    head,
    `<b>${esc(r.title)}</b>`,
    `🗓 ${when(r)} · ${CITY_RU[r.city]}`,
    `Место: ${esc(r.place_name)}`,
    `Цена: ${priceText(r)}`,
    safeLink(r.url) ? `🔗 ${safeLink(r.url)}` : null,
    r.description_short ? esc(r.description_short) : null,
    `Автор: ${r.submitted_by_telegram_id} (одобрено ${r.approved_count ?? 0}, отклонено ${r.rejected_count ?? 0}${r.trusted ? ", доверенный" : ""})`,
  ].filter(Boolean).join("\n");
}
/** The admin's card of a place suggestion: the same card the bot shows, plus the author line. */
function placeCardText(r: CardRow, head: string): string {
  const d = r.suggest_data as Record<string, unknown>;
  const body = isExhibitionKind(d) ? previewHtml(d, new Date(), null) : placeCard(d, { byUsers: true });
  return [
    head.replace("Событие", "Место"),
    CITY_RU[r.city] + (isExhibitionKind(d) ? "" : ""),
    body,
    `Автор: ${r.submitted_by_telegram_id} (одобрено ${r.approved_count ?? 0}, отклонено ${r.rejected_count ?? 0}${r.trusted ? ", доверенный" : ""})`,
  ].join("\n");
}
export const reviewButtons = (id: string): Button[][] => [
  [{ text: "Одобрить", callback_data: `um:ok:${id}` }, { text: "Отклонить", callback_data: `um:no:${id}` }],
  [{ text: "Правка", callback_data: `um:ed:${id}` }, { text: "Забанить автора", callback_data: `um:ban:${id}` }],
];
export const hideButtons = (id: string): Button[][] => [[{ text: "Скрыть", callback_data: `um:hide:${id}` }]];

const CARD_SQL = `SELECT e.id, e.title, e.city, e.start_at, e.end_at, e.address, e.suggest_kind, e.suggest_data, e.all_day, e.place_name, e.category, e.price_type, e.price_from, e.url, e.description_short,
  e.submitted_by_telegram_id, e.status, a.approved_count, a.rejected_count, a.trusted
  FROM events e LEFT JOIN event_authors a ON a.telegram_id = e.submitted_by_telegram_id`;
export async function loadCard(q: Queryable, id: string): Promise<CardRow | null> {
  return (await q.query(`${CARD_SQL} WHERE e.id = $1 AND e.submitted_by_telegram_id IS NOT NULL`, [id])).rows[0] ?? null;
}

export async function notifyAdmin(db: Queryable, id: string, ctx: Ctx, head?: string) {
  const adminId = ctx.env.ADMIN_TELEGRAM_ID?.trim();
  if (!adminId) return;
  const card = await loadCard(db, id);
  if (!card) return;
  const pending = card.status === "needs_review";
  await dm(adminId, cardText(card, head ?? (pending ? "🆕 Событие от участника" : "ℹ️ Опубликовано автоматически (доверенный автор)")), ctx, pending ? reviewButtons(id) : hideButtons(id));
}

// ---- submit
const SUBMIT_COLS = `city, title, start_at, end_at, all_day, place_name, address, category, price_type, price_from, price_to, url, description_short, status, fingerprint, primary_source_id, submitted_by_telegram_id, submitted_at, description_by`;

export async function submitEvent(db: Db, telegramId: number, raw: unknown, ctx: Ctx): Promise<SubmitResult> {
  const r = await submitEventRow(db, telegramId, raw, ctx);
  if (r.ok) await logUsage(db, telegramId, "suggestion_submitted", { kind: "event" });
  return r;
}

async function submitEventRow(db: Db, telegramId: number, raw: unknown, ctx: Ctx): Promise<SubmitResult> {
  const now = ctx.now ?? new Date();
  const v = validateSubmission(raw, now);
  if (!v.ok) return { ok: false, code: "invalid", error: v.error };
  const n = toNorm(v.value, now);
  if (!n.ok) return { ok: false, code: "invalid", error: n.error };
  const e = n.event;
  const fp = fingerprint(e.title, e.placeName, e.startAt);

  const out = await inTx<SubmitResult>(db, async (q) => {
    await q.query("SELECT pg_advisory_xact_lock($1::bigint)", [String(telegramId)]); // one submission at a time per author: limits cannot be raced
    const author = await getAuthor(q, telegramId);
    if (author.banned) return { ok: false, code: "banned", error: "Вы не можете предлагать события." };
    const c = (await q.query(
      `SELECT count(*) FILTER (WHERE submitted_at > $2)::int AS d, count(*) FILTER (WHERE submitted_at > $3)::int AS w FROM events WHERE submitted_by_telegram_id = $1 AND suggest_kind IS NULL`,
      [telegramId, new Date(now.getTime() - 86_400_000), new Date(now.getTime() - 7 * 86_400_000)],
    )).rows[0];
    if (c.d >= LIMIT_PER_DAY) return { ok: false, code: "limit", error: `Не больше ${LIMIT_PER_DAY} событий в сутки. Попробуйте завтра.` };
    if (c.w >= LIMIT_PER_WEEK) return { ok: false, code: "limit", error: `Не больше ${LIMIT_PER_WEEK} событий в неделю.` };
    if ((await q.query("SELECT 1 FROM events WHERE fingerprint = $1", [fp])).rows[0]) return { ok: false, code: "duplicate", error: "Такое событие уже есть: то же название, место и день." };
    const status = author.trusted ? "ok" : "needs_review";
    const ins = await q.query(
      `INSERT INTO events (${SUBMIT_COLS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, CASE WHEN $13::text IS NULL THEN NULL ELSE 'user' END) ON CONFLICT (fingerprint) DO NOTHING RETURNING id`,
      [e.city, e.title, e.startAt, e.endAt, e.allDay, e.placeName, e.address, e.category, e.priceType, e.priceFrom, e.priceTo, e.url, e.descriptionShort, status, fp, await userSourceId(q, e.city), telegramId, now],
    );
    if (!ins.rows[0]) return { ok: false, code: "duplicate", error: "Такое событие уже есть: то же название, место и день." };
    return { ok: true, id: ins.rows[0].id, status };
  });
  if (out.ok) await notifyAdmin(db, out.id, ctx);
  return out;
}

// ---- author self-service
const PLACE_STATUS_RU: Record<string, string> = { needs_review: "🕓 на модерации", ok: "✅ принято", rejected: "❌ отклонено", cancelled: "🚫 отменено" };
const STATUS_RU: Record<string, string> = { needs_review: "🕓 на проверке", ok: "✅ опубликовано", rejected: "❌ отклонено", cancelled: "🚫 отменено" };
export type MyEvent = { suggestKind: string | null; address: string | null; id: string; title: string; city: City; startAt: string; allDay: boolean; place: string; status: string; statusLabel: string; note: string | null; upcoming: boolean; description: string | null; url: string | null; priceType: string; priceFrom: number | null };

export async function myEvents(q: Queryable, telegramId: number, now = new Date()): Promise<MyEvent[]> {
  const r = await q.query(
    `SELECT id, title, city, start_at, all_day, place_name, address, suggest_kind, status, moderation_note, description_short, url, price_type, price_from, COALESCE(end_at, start_at) > $2 AS upcoming
     FROM events WHERE submitted_by_telegram_id = $1 ORDER BY submitted_at DESC LIMIT 20`,
    [telegramId, now],
  );
  return r.rows.map((x) => ({
    suggestKind: x.suggest_kind, address: x.address, id: x.id, title: x.title, city: x.city, startAt: new Date(x.start_at).toISOString(), allDay: x.all_day, place: x.place_name, status: x.status, statusLabel: (x.suggest_kind ? PLACE_STATUS_RU : STATUS_RU)[x.status] ?? x.status,
    note: x.moderation_note, upcoming: x.upcoming, description: x.description_short, url: x.url, priceType: x.price_type, priceFrom: x.price_from === null ? null : Number(x.price_from),
  }));
}

export async function cancelOwn(db: Queryable, id: string, telegramId: number, now = new Date()): Promise<{ ok: true; changed: boolean } | { ok: false; error: string }> {
  const r = await db.query(
    `UPDATE events SET status = 'cancelled', updated_at = now() WHERE id = $1 AND submitted_by_telegram_id = $2 AND status IN ('needs_review', 'ok') AND COALESCE(end_at, start_at) > $3 RETURNING id`,
    [id, telegramId, now],
  );
  if (r.rows[0]) return { ok: true, changed: true };
  const e = (await db.query("SELECT status FROM events WHERE id = $1 AND submitted_by_telegram_id = $2", [id, telegramId])).rows[0];
  if (!e) return { ok: false, error: "Событие не найдено" };
  if (e.status === "cancelled") return { ok: true, changed: false }; // double click
  return { ok: false, error: "Это событие уже нельзя отменить" };
}

// Editing an approved event puts it back on review unless the author is trusted.
export async function editOwn(db: Db, id: string, telegramId: number, raw: unknown, ctx: Ctx): Promise<SubmitResult> {
  const now = ctx.now ?? new Date();
  const v = validateSubmission(raw, now);
  if (!v.ok) return { ok: false, code: "invalid", error: v.error };
  const n = toNorm(v.value, now);
  if (!n.ok) return { ok: false, code: "invalid", error: n.error };
  const e = n.event;
  const fp = fingerprint(e.title, e.placeName, e.startAt);
  const out = await inTx<(SubmitResult & { was?: string }) | { ok: false; code: "not_found"; error: string }>(db, async (q) => {
    const cur = (await q.query("SELECT status, city, COALESCE(end_at, start_at) AS last FROM events WHERE id = $1 AND submitted_by_telegram_id = $2 FOR UPDATE", [id, telegramId])).rows[0];
    if (!cur) return { ok: false, code: "not_found", error: "Событие не найдено" };
    const author = await getAuthor(q, telegramId);
    if (author.banned) return { ok: false, code: "banned", error: "Вы не можете предлагать события." };
    if (!["needs_review", "ok"].includes(cur.status) || new Date(cur.last) <= now) return { ok: false, code: "not_editable", error: "Это событие уже нельзя изменить" };
    if (e.city !== cur.city) return { ok: false, code: "invalid", error: "Город менять нельзя: отмените событие и создайте новое" };
    if ((await q.query("SELECT 1 FROM events WHERE fingerprint = $1 AND id <> $2", [fp, id])).rows[0]) return { ok: false, code: "duplicate", error: "Такое событие уже есть: то же название, место и день." };
    const status = author.trusted ? "ok" : "needs_review";
    await q.query(
      `UPDATE events SET title=$2, start_at=$3, end_at=$4, all_day=$5, place_name=$6, category=$7, price_type=$8, price_from=$9, price_to=$10, url=$11, description_short=$12,
         fingerprint=$13, status=$14, description_by = CASE WHEN $12::text IS NULL THEN NULL ELSE 'user' END, moderation_note=NULL, updated_at=now() WHERE id = $1`,
      [id, e.title, e.startAt, e.endAt, e.allDay, e.placeName, e.category, e.priceType, e.priceFrom, e.priceTo, e.url, e.descriptionShort, fp, status],
    );
    return { ok: true, id, status, was: cur.status };
  });
  if (out.ok && out.status === "needs_review") await notifyAdmin(db, id, ctx, "✏️ Событие изменено, нужна проверка");
  return out;
}

// ---- moderation (every function is idempotent: the UPDATE only matches the state it moves from)
export type Decision = { changed: false } | { changed: true; authorId: number; title: string; trustedNow?: boolean; reason?: string | null };

export async function approveEvent(db: Db, id: string): Promise<Decision> {
  const d = await approveRow(db, id);
  if (d.changed) await logUsage(db, d.authorId, "suggestion_approved");
  return d;
}

async function approveRow(db: Db, id: string): Promise<Decision> {
  return inTx<Decision>(db, async (q) => {
    const r = await q.query(
      `UPDATE events SET status = 'ok', moderation_note = NULL, updated_at = now() WHERE id = $1 AND status = 'needs_review' AND submitted_by_telegram_id IS NOT NULL RETURNING submitted_by_telegram_id AS a, title`,
      [id],
    );
    if (!r.rows[0]) return { changed: false };
    const authorId = Number(r.rows[0].a);
    const author = await getAuthor(q, authorId);
    const count = author.approved_count + 1;
    const trustedNow = !author.trusted && !author.banned && count >= TRUST_AFTER;
    await q.query("UPDATE event_authors SET approved_count = $2, trusted = trusted OR $3, updated_at = now() WHERE telegram_id = $1", [authorId, count, trustedNow]);
    await materialize(q, id); // a suggested place becomes a venue (no-op for events)
    return { changed: true, authorId, title: r.rows[0].title, trustedNow };
  });
}

export async function rejectEvent(db: Db, id: string, reason: string | null): Promise<Decision> {
  const d = await rejectRow(db, id, reason);
  if (d.changed) await logUsage(db, d.authorId, "suggestion_rejected");
  return d;
}

async function rejectRow(db: Db, id: string, reason: string | null): Promise<Decision> {
  return inTx<Decision>(db, async (q) => {
    const note = reason ? reason.slice(0, 200) : null;
    const r = await q.query(
      `UPDATE events SET status = 'rejected', moderation_note = $2, updated_at = now() WHERE id = $1 AND status IN ('needs_review', 'ok') AND submitted_by_telegram_id IS NOT NULL RETURNING submitted_by_telegram_id AS a, title`,
      [id, note],
    );
    if (!r.rows[0]) return { changed: false };
    const authorId = Number(r.rows[0].a);
    await getAuthor(q, authorId);
    await dematerialize(q, id); // a venue created from this suggestion goes with it
    await q.query("UPDATE event_authors SET rejected_count = rejected_count + 1, updated_at = now() WHERE telegram_id = $1", [authorId]);
    return { changed: true, authorId, title: r.rows[0].title, reason: note };
  });
}

export async function setAuthorFlag(db: Queryable, telegramId: number, flag: "trusted" | "banned", value: boolean): Promise<{ changed: boolean; rejectedPending: number }> {
  const before = await getAuthor(db, telegramId);
  await db.query(`UPDATE event_authors SET ${flag} = $2, updated_at = now() WHERE telegram_id = $1`, [telegramId, value]);
  let rejectedPending = 0;
  if (flag === "banned" && value) {
    const r = await db.query(
      `UPDATE events SET status = 'rejected', moderation_note = 'Автор заблокирован', updated_at = now() WHERE submitted_by_telegram_id = $1 AND status = 'needs_review' RETURNING id`,
      [telegramId],
    );
    rejectedPending = r.rows.length;
  }
  return { changed: before[flag] !== value, rejectedPending };
}

/** Recently approved suggestions (published events and accepted places), newest first: the admin can still hide them. */
export async function approvedSuggestions(q: Queryable, limit = 10): Promise<{ rows: CardRow[]; total: number }> {
  const rows = (await q.query(`${CARD_SQL} WHERE e.status = 'ok' AND e.submitted_by_telegram_id IS NOT NULL ORDER BY e.updated_at DESC LIMIT $1`, [limit])).rows;
  const total = (await q.query("SELECT count(*)::int AS n FROM events WHERE status = 'ok' AND submitted_by_telegram_id IS NOT NULL")).rows[0].n;
  return { rows, total };
}
export async function pendingEvents(q: Queryable, limit = 10): Promise<{ rows: CardRow[]; total: number }> {
  const rows = (await q.query(`${CARD_SQL} WHERE e.status = 'needs_review' AND e.submitted_by_telegram_id IS NOT NULL ORDER BY e.submitted_at LIMIT $1`, [limit])).rows;
  const total = (await q.query("SELECT count(*)::int AS n FROM events WHERE status = 'needs_review' AND submitted_by_telegram_id IS NOT NULL")).rows[0].n;
  return { rows, total };
}
