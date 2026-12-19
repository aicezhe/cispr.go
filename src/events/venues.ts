// Venue registry: data/venues_parma.json -> venues + one event_source per venue with an exhibitions page + seed exhibitions.
import type { Queryable } from "./db.ts";
import { hostOf } from "./normalize.ts";
import { parsePrice } from "./price.ts";
import { MANUAL_EXHIBITIONS, SEED_SOURCE_NAME, type SeedExhibition } from "./sources.ts";
import { fingerprint } from "./text.ts";
import { endOfRomeDay, parseDay, startOfRomeDay } from "./time.ts";
import type { City } from "./types.ts";

export const VENUE_TYPES = ["museum", "gallery", "palace", "theatre", "church", "university_museum"] as const;
export type VenueData = {
  name: string; type: (typeof VENUE_TYPES)[number]; address: string | null; website: string | null; exhibitions_url: string | null; tickets_url: string | null;
  ticket_info: string | null; parent: string | null; outside_city: boolean; verified_at: string | null; notes: string | null;
  check: null | { adapter: string; mode: string; cadence: "daily" | "weekly"; [k: string]: unknown };
};
export type VenueFile = { city: City; verified_on: string; venues: VenueData[] };

// Problems found in the data file; empty = fine. A URL may only be stored with a verification date, or with a note saying why not.
export function validateVenueFile(f: VenueFile): string[] {
  const bad: string[] = [];
  const names = new Set<string>();
  for (const v of f.venues) {
    if (names.has(v.name)) bad.push(`${v.name}: duplicate name`);
    names.add(v.name);
    if (!(VENUE_TYPES as readonly string[]).includes(v.type)) bad.push(`${v.name}: bad type ${v.type}`);
    const urls = [v.website, v.exhibitions_url, v.tickets_url].filter(Boolean) as string[];
    for (const u of urls) if (!/^https?:\/\//.test(u)) bad.push(`${v.name}: ${u} is not an http(s) URL`);
    if (urls.length && !v.verified_at) bad.push(`${v.name}: has URLs but no verified_at`);
    if (!urls.length && !v.notes) bad.push(`${v.name}: no URL and no note explaining why`);
    if (v.exhibitions_url && v.website && hostOf(v.exhibitions_url) !== hostOf(v.website)) bad.push(`${v.name}: exhibitions_url is on another host`);
    if (v.exhibitions_url && !v.check) bad.push(`${v.name}: exhibitions_url without a check config`);
    if (v.check && !v.exhibitions_url) bad.push(`${v.name}: check config without exhibitions_url`);
    if (v.check && !["daily", "weekly"].includes(v.check.cadence)) bad.push(`${v.name}: bad cadence`);
    if (v.parent && !f.venues.some((p) => p.name === v.parent)) bad.push(`${v.name}: unknown parent ${v.parent}`);
    if (v.parent === v.name) bad.push(`${v.name}: its own parent`);
  }
  return bad;
}

const FETCH_METHOD: Record<string, string> = { llm: "html_llm", ical: "ical" };

/** Problems in data/exhibitions.json (a description wins over the model, so it must be clean). */
export function validateSeedExhibitions(list: typeof MANUAL_EXHIBITIONS = MANUAL_EXHIBITIONS): string[] {
  const errs: string[] = [];
  for (const x of list) {
    if (x.description !== undefined && (!x.description.trim() || x.description.length > 200 || /[<>]/.test(x.description))) errs.push(`${x.title}: description must be 1-200 chars without HTML`);
    for (const t of [x.price, x.price_text]) if (t !== undefined && parsePrice(t).type === "unknown") errs.push(`${x.title}: price «${t}» is not understood`);
    for (const k of ["price_full", "price_reduced", "price_weekend"] as const) if (x[k] !== undefined && !(typeof x[k] === "number" && x[k]! > 0)) errs.push(`${x.title}: ${k} must be a positive number`);
    if ((x.price_reduced !== undefined || x.price_weekend !== undefined) && x.price_full === undefined && !x.price_text && !x.price) errs.push(`${x.title}: price_reduced/price_weekend need price_full or price_text`);
    if (x.price_note !== undefined && (!x.price_note.trim() || x.price_note.length > 120 || /[<>]/.test(x.price_note))) errs.push(`${x.title}: price_note must be 1-120 chars without HTML`);
    if (x.permanent !== undefined && typeof x.permanent !== "boolean") errs.push(`${x.title}: permanent must be true or false`);
    if (!x.end && x.permanent !== true) errs.push(`${x.title}: end date is required unless permanent is true`);
    if (x.address !== undefined && (!x.address.trim() || x.address.length > 200 || /[<>]/.test(x.address))) errs.push(`${x.title}: address must be 1-200 chars without HTML`);
    if (x.official_url !== undefined && !/^https:\/\/[^\s<>"]+$/.test(x.official_url)) errs.push(`${x.title}: official_url must be an https link`);
  }
  return errs;
}

export async function seedVenues(q: Queryable, f: VenueFile): Promise<{ venues: number; sources: number; exhibitions: number; updated: number }> {
  const bad = validateVenueFile(f);
  if (bad.length) throw new Error("venue data invalid:\n" + bad.join("\n"));
  let sources = 0;
  const ids = new Map<string, string>();
  for (const v of f.venues) {
    let sourceId: string | null = null;
    if (v.check && v.exhibitions_url && v.website) {
      const cfg = { ...v.check, exhibitions: true, url: v.exhibitions_url, defaultPlace: v.name, defaultAddress: v.address };
      const r = await q.query(
        `INSERT INTO event_sources (city, name, base_url, domain, kind, fetch_method, fetch_config, trust_rank, status, enabled, robots_ok, notes, added_by)
         VALUES ($1,$2,$3,$4,'official_venue',$5,$6::jsonb,1,'candidate',false,true,$7,'seed')
         ON CONFLICT (city, name) DO UPDATE SET base_url = EXCLUDED.base_url, domain = EXCLUDED.domain, fetch_method = EXCLUDED.fetch_method,
           fetch_config = EXCLUDED.fetch_config, notes = EXCLUDED.notes, kind = 'official_venue', trust_rank = 1,
           status = CASE WHEN event_sources.status = 'disabled' AND NOT event_sources.enabled THEN 'candidate' ELSE event_sources.status END
         RETURNING id`,
        [f.city, v.name, v.website, hostOf(v.website), FETCH_METHOD[v.check.mode] ?? "html", JSON.stringify(cfg), v.notes],
      );
      sourceId = r.rows[0].id;
      sources++;
    }
    const r = await q.query(
      `INSERT INTO venues (city, name, type, address, website, exhibitions_url, tickets_url, ticket_info, outside_city, verified_at, notes, source_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (city, name) DO UPDATE SET type = EXCLUDED.type, address = EXCLUDED.address, website = EXCLUDED.website, exhibitions_url = EXCLUDED.exhibitions_url,
         tickets_url = EXCLUDED.tickets_url, ticket_info = EXCLUDED.ticket_info, outside_city = EXCLUDED.outside_city, verified_at = EXCLUDED.verified_at, notes = EXCLUDED.notes, source_id = EXCLUDED.source_id
       RETURNING id`,
      [f.city, v.name, v.type, v.address, v.website, v.exhibitions_url, v.tickets_url, v.ticket_info, v.outside_city, v.verified_at, v.notes, sourceId],
    );
    ids.set(v.name, r.rows[0].id);
  }
  for (const v of f.venues) await q.query("UPDATE venues SET parent_venue_id = $2 WHERE id = $1", [ids.get(v.name), v.parent ? ids.get(v.parent) : null]);

  // Seed exhibitions. A row with the same title is corrected in place (dates, venue), never duplicated.
  await q.query(
    `INSERT INTO event_sources (city, name, kind, fetch_method, trust_rank, status, enabled, added_by, notes)
     VALUES ($1,$2,'manual','manual',5,'active',true,'seed','Exhibitions typed in from the brief; a venue page outranks them.') ON CONFLICT (city, name) DO NOTHING`,
    [f.city, SEED_SOURCE_NAME],
  );
  const seedSrc = (await q.query("SELECT id FROM event_sources WHERE city = $1 AND name = $2", [f.city, SEED_SOURCE_NAME])).rows[0].id;
  let inserted = 0, updated = 0;
  const badSeed = validateSeedExhibitions();
  if (badSeed.length) throw new Error("data/exhibitions.json: " + badSeed.join("; "));
  for (const x of MANUAL_EXHIBITIONS) {
    const pr = handPrice(x);
    const start = startOfRomeDay(parseDay(x.start));
    const end = x.end ? endOfRomeDay(parseDay(x.end)) : null;
    const fp = fingerprint(x.title, x.place, start);
    const venueId = x.venue ? (ids.get(x.venue) ?? null) : null;
    const old = await q.query("SELECT id FROM events WHERE city = $1 AND category = 'exhibition' AND lower(title) = lower($2) ORDER BY created_at LIMIT 1", [f.city, x.title]);
    if (old.rows[0]) {
      await q.query(
        `UPDATE events SET start_at = $2, end_at = $3, place_name = $4, fingerprint = $5, venue_id = $6, added_by = 'seed', all_day = true, updated_at = now() WHERE id = $1`,
        [old.rows[0].id, start, end, x.place, fp, venueId],
      );
      await applyHandData(q, old.rows[0].id, x, pr);
      updated++;
    } else {
      const r = await q.query(
        `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, category, price_type, fingerprint, primary_source_id, venue_id, added_by)
         VALUES ($1,$2,$3,$4,true,$5,'exhibition','unknown',$6,$7,$8,'seed') ON CONFLICT (fingerprint) DO NOTHING RETURNING id`,
        [f.city, x.title, start, end, x.place, fp, seedSrc, venueId],
      );
      if (r.rows[0]) {
        inserted++;
        await applyHandData(q, r.rows[0].id, x, pr);
        await q.query("INSERT INTO event_source_links (event_id, source_id, source_url) VALUES ($1,$2,'seed') ON CONFLICT DO NOTHING", [r.rows[0].id, seedSrc]);
      }
    }
  }
  return { venues: f.venues.length, sources, exhibitions: inserted, updated };
}

/** The hand-typed price of a seed exhibition: explicit numbers win over the parsed text. Null = nothing given. */
export function handPrice(x: SeedExhibition): ReturnType<typeof parsePrice> | null {
  const text = x.price_text ?? x.price;
  const parsed = text ? parsePrice(text) : null;
  if (x.price_full !== undefined) return { type: "paid", from: x.price_full, to: x.price_full, reduced: x.price_reduced ?? parsed?.reduced ?? null, weekend: x.price_weekend ?? parsed?.weekend ?? null };
  return parsed;
}

// Hand-entered facts from data/exhibitions.json win over the model and over source values. A field the file does not have is left alone.
async function applyHandData(q: Queryable, id: string, x: SeedExhibition, pr: ReturnType<typeof parsePrice> | null) {
  if (x.description) {
    await q.query(
      "UPDATE events SET description_short = $2, description_by = 'manual', description_evidence = NULL, description_generated_at = now() WHERE id = $1",
      [id, x.description.trim()],
    );
  }
  if (pr && pr.type !== "unknown") {
    await q.query("UPDATE events SET price_type = $2, price_from = $3, price_to = $4, price_reduced = $5, price_weekend = $6, price_by = 'manual', price_evidence = NULL, price_source_url = NULL, price_source_hash = NULL, price_source_kind = NULL WHERE id = $1", [id, pr.type, pr.from, pr.to, pr.reduced ?? null, pr.weekend ?? null]);
  }
  if (x.price_note) await q.query("UPDATE events SET price_note = $2, price_by = COALESCE(price_by, 'manual') WHERE id = $1", [id, x.price_note.trim()]);
  await q.query("UPDATE events SET permanent = $2 WHERE id = $1", [id, x.permanent === true]);
  if (x.address) await q.query("UPDATE events SET address_override = $2 WHERE id = $1", [id, x.address.trim()]);
  if (x.official_url) await q.query("UPDATE events SET url = $2 WHERE id = $1", [id, x.official_url]);
}
