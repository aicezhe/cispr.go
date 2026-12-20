// A suggested place (type-aware /suggest): drafts in the DB, the submission (limits, dedupe), and what moderation turns it into.
//  - the suggestion is an events row (submitted_by_telegram_id + suggest_kind + suggest_data): the queue, the author's limits and /myevents already work on those;
//  - approval makes a venue (museum / theatre / permanent_place) for a place, or leaves the exhibition row as the card (exhibition kinds);
//  - user words stay user words: description_by / price_by = 'user'. Nothing the author typed is fetched.
import { logUsage } from "../analytics/usage.ts";
import { inTx, type Db, type Queryable } from "./db.ts";
import { esc } from "./format.ts";
import { nameKey } from "./clubs.ts";
import { COMMON_HEAD, COMMON_TAIL, SCHEMAS, isSuggestType, type SuggestType } from "../suggest/schemas.ts";
import { fieldList, newDraft, type Draft } from "../suggest/engine.ts";
import { isExhibitionKind, materialize } from "./placeMaterialize.ts";
import { BY_USERS_MARK, placeCard } from "../suggest/card.ts";
import { checkField, parseUserPrice } from "../suggest/validate.ts";
import { normalize_title, fingerprint } from "./text.ts";
import { endOfRomeDay, parseDay, romeDate, startOfRomeDay } from "./time.ts";
import { categoryForActivity } from "./typeMap.ts";
import { getAuthor, notifyAdmin, userSourceId, type Ctx } from "./userEvents.ts";
import { CITIES, type City } from "./types.ts";

export const SUGGEST_LIMIT_PER_DAY = 5;
export const DRAFT_TTL_HOURS = 24;

// ---- drafts
export type StoredDraft = Draft & { chat: number; mid: number | null };
export async function loadDraft(q: Queryable, userId: number, now: Date): Promise<StoredDraft | null> {
  await q.query("DELETE FROM suggest_drafts WHERE expires_at < $1", [now]); // 24 h, whoever the draft belongs to
  const r = (await q.query("SELECT * FROM suggest_drafts WHERE user_id = $1", [userId])).rows[0];
  if (!r) return null;
  return { step: r.step, data: r.data, trail: r.trail, editing: r.editing, nudged: r.nudged, cal: r.cal, chat: Number(r.chat_id), mid: r.message_id === null ? null : Number(r.message_id) };
}
export async function saveDraft(q: Queryable, userId: number, d: StoredDraft, now: Date): Promise<void> {
  await q.query(
    `INSERT INTO suggest_drafts (user_id, chat_id, message_id, step, data, trail, editing, nudged, cal, updated_at, expires_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10, $10::timestamptz + make_interval(hours => $11))
     ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, message_id = EXCLUDED.message_id, step = EXCLUDED.step, data = EXCLUDED.data, trail = EXCLUDED.trail,
       editing = EXCLUDED.editing, nudged = EXCLUDED.nudged, cal = EXCLUDED.cal, updated_at = EXCLUDED.updated_at, expires_at = EXCLUDED.expires_at`,
    [userId, d.chat, d.mid, d.step, JSON.stringify(d.data), JSON.stringify(d.trail), d.editing, d.nudged, d.cal, now, DRAFT_TTL_HOURS],
  );
}
export const deleteDraft = (q: Queryable, userId: number) => q.query("DELETE FROM suggest_drafts WHERE user_id = $1", [userId]);
export const startDraft = (city: City | null, chat: number): StoredDraft => ({ ...newDraft(city), chat, mid: null });

// ---- what the data means
const priceOf = (data: Record<string, unknown>) => (typeof data.price === "string" ? parseUserPrice(data.price) : null);

// ---- dedupe: normalized (city, name) against venues, exhibitions and pending/published suggestions
export type Existing = { html: string };
export async function findExisting(q: Queryable, city: City, name: string): Promise<Existing | null> {
  const key = normalize_title(name);
  if (!key) return null;
  const v = (await q.query("SELECT name, address, website, suggested_by FROM venues WHERE city = $1", [city])).rows.find((r) => normalize_title(r.name) === key);
  if (v) return { html: [`📍 <b>${esc(v.name)}</b>`, v.address ? esc(v.address) : null, v.website ? esc(v.website) : null, v.suggested_by ? BY_USERS_MARK : null].filter(Boolean).join("\n") };
  const e = (await q.query(
    `SELECT title, suggest_kind, suggest_data FROM events WHERE city = $1 AND status IN ('needs_review', 'ok') AND (suggest_kind IS NOT NULL OR category = 'exhibition')`, [city],
  )).rows.find((r) => normalize_title(r.title) === key);
  if (e) return { html: e.suggest_data ? placeCard(e.suggest_data, { byUsers: true }) : `🎨 <b>${esc(e.title)}</b>` };
  return null;
}

// ---- submit
export type PlaceResult =
  | { ok: true; id: string; status: "needs_review" | "ok" }
  | { ok: false; code: "invalid" | "banned" | "limit" | "duplicate"; error: string; existingHtml?: string; field?: string };

/** Every answer is checked again against the schema before anything is stored (a draft is never trusted). */
export function validateDraft(data: Record<string, unknown>, now: Date): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (!CITIES.includes(data.city as City)) return { ok: false, error: "Выберите город" };
  if (!isSuggestType(data.type)) return { ok: false, error: "Выберите тип" };
  const out: Record<string, unknown> = { city: data.city, type: data.type };
  for (const [k, v] of Object.entries(SCHEMAS[data.type].defaults ?? {})) out[k] = v;
  for (const f of fieldList(data)) {
    const raw = data[f.id];
    if (raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length)) {
      if (f.required) return { ok: false, error: `${f.label}: обязательное поле` };
      continue;
    }
    const r = checkField(f, raw, now);
    if (!r.ok) return { ok: false, error: r.error };
    out[f.id] = r.value;
  }
  return { ok: true, value: out };
}

export async function submitPlace(db: Db, userId: number, raw: Record<string, unknown>, ctx: Ctx): Promise<PlaceResult> {
  const r = await submitPlaceRow(db, userId, raw, ctx);
  if (r.ok) await logUsage(db, userId, "suggestion_submitted", { kind: "place" });
  return r;
}

async function submitPlaceRow(db: Db, userId: number, raw: Record<string, unknown>, ctx: Ctx): Promise<PlaceResult> {
  const now = ctx.now ?? new Date();
  const v = validateDraft(raw, now);
  if (!v.ok) return { ok: false, code: "invalid", error: v.error };
  const d = v.value;
  if (typeof d.cinema === "string") {
    // the named cinema must be one of the city's cinemas (venues of type cinema): it is stored under its canonical name
    const key = nameKey(d.cinema);
    const hit = (await db.query("SELECT name FROM venues WHERE city = $1 AND type = 'cinema'", [d.city])).rows.find((r: { name: string }) => nameKey(r.name) === key);
    if (!hit) return { ok: false, code: "invalid", error: `Кинотеатр «${d.cinema}» не найден в списке города (/events → Кино → Кинотеатры). Проверьте название или пропустите поле.`, field: "cinema" };
    d.cinema = hit.name;
  }
  const type = d.type as SuggestType;
  const city = d.city as City;
  const exhibition = isExhibitionKind(d);
  const permanent = !(exhibition && d.kind === "temp_exhibition");
  const today = romeDate(now);
  const start = startOfRomeDay(parseDay(today));
  const end = d.kind === "temp_exhibition" && typeof d.end_date === "string" ? endOfRomeDay(parseDay(d.end_date)) : null;
  const p = priceOf(d);
  const pr = p?.ok ? p.value : null;
  const name = String(d.name);
  const fp = fingerprint(name, `${city}:${type}:${name}`, start);

  const out = await inTx<PlaceResult>(db, async (q) => {
    await q.query("SELECT pg_advisory_xact_lock($1::bigint)", [String(userId)]); // one submission at a time per author: the limit cannot be raced
    const author = await getAuthor(q, userId);
    if (author.banned) return { ok: false, code: "banned", error: "Вы не можете предлагать места." };
    const n = (await q.query("SELECT count(*)::int AS n FROM events WHERE submitted_by_telegram_id = $1 AND suggest_kind IS NOT NULL AND submitted_at > $2", [userId, new Date(now.getTime() - 86_400_000)])).rows[0].n;
    if (n >= SUGGEST_LIMIT_PER_DAY) return { ok: false, code: "limit", error: `Не больше ${SUGGEST_LIMIT_PER_DAY} предложений в сутки. Попробуйте завтра.` };
    const dup = await findExisting(q, city, name);
    if (dup) return { ok: false, code: "duplicate", error: "уже есть", existingHtml: dup.html };
    const status = author.trusted ? "ok" : "needs_review";
    const descr = exhibition ? ((d.description as string | undefined) ?? (d.note as string | undefined) ?? null) : ((d.note as string | undefined) ?? null);
    const ins = await q.query(
      `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, address, category, price_type, price_from, price_to, price_reduced, url, description_short, status, fingerprint,
         primary_source_id, submitted_by_telegram_id, submitted_at, description_by, price_by, permanent, suggest_kind, suggest_data)
       VALUES ($1,$2,$3,$4,true,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, CASE WHEN $13::text IS NULL THEN NULL ELSE 'user' END, CASE WHEN $8 = 'unknown' THEN NULL ELSE 'user' END,$19,$20,$21::jsonb)
       ON CONFLICT (fingerprint) DO NOTHING RETURNING id`,
      [city, name, start, end, exhibition ? String(d.address) : name, String(d.address), exhibition ? "exhibition" : categoryForActivity(type), pr ? pr.type : "unknown", pr?.from ?? null, pr ? (pr.type === "free" ? null : pr.to) : null,
        pr?.reduced ?? null, (d.link as string | undefined) ?? null, descr, status, fp, await userSourceId(q, city), userId, now, permanent, type, JSON.stringify(d)],
    );
    if (!ins.rows[0]) return { ok: false, code: "duplicate", error: "уже есть" };
    if (status === "ok") await materialize(q, ins.rows[0].id);
    return { ok: true, id: ins.rows[0].id, status };
  });
  if (out.ok) await notifyAdmin(db, out.id, ctx);
  return out;
}

// ---- the admin's «Правка» for a suggestion: name, address, link, note
const EDITABLE: Record<string, string> = { название: "name", адрес: "address", ссылка: "link", заметка: "note", описание: "note" };
export async function adminEditPlace(db: Db, id: string, field: string, value: string, now: Date): Promise<{ ok: true } | { ok: false; error: string }> {
  const key = EDITABLE[field.toLowerCase()];
  if (!key) return { ok: false, error: "для места можно править: название, адрес, ссылка, заметка" };
  const row = (await db.query("SELECT suggest_kind, suggest_data, venue_id, category FROM events WHERE id = $1 AND suggest_kind IS NOT NULL", [id])).rows[0];
  if (!row) return { ok: false, error: "предложение не найдено" };
  const f = [...COMMON_HEAD, ...SCHEMAS[row.suggest_kind as SuggestType].fields, ...COMMON_TAIL].find((x) => x.id === key)!;
  const r = checkField(f, value.trim() === "-" ? "" : value, now);
  if (!r.ok) return { ok: false, error: r.error };
  if (f.required && !r.value) return { ok: false, error: `${f.label}: обязательное поле` };
  const data = { ...(row.suggest_data as Record<string, unknown>), [key]: r.value };
  if (r.value === null || r.value === "") delete data[key];
  const col = { name: "title", address: "address", link: "url", note: "description_short" }[key]!;
  await inTx(db, async (q) => {
    await q.query(`UPDATE events SET ${col} = $2, suggest_data = $3::jsonb, updated_at = now() WHERE id = $1`, [id, (r.value as string) || null, JSON.stringify(data)]);
    if (key === "name") await q.query("UPDATE events SET place_name = CASE WHEN category = 'exhibition' THEN place_name ELSE $2 END WHERE id = $1", [id, r.value]);
    if (row.venue_id) {
      const vcol = { name: "name", address: "address", link: "website" }[key as "name" | "address" | "link"];
      if (vcol) await q.query(`UPDATE venues SET ${vcol} = $2 WHERE id = $1`, [row.venue_id, (r.value as string) || null]);
    }
  });
  return { ok: true };
}
