// Cafés, bars and restaurants as venues (type 'cafe'): data/cafes_<city>.json -> venues.
// Only: name, address, website, kind_detail, format, source_note. No ratings, prices, hours, queues or tips; price_tier stays null.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "./db.ts";
import { nameKey, sameVenue } from "./clubs.ts";
import { KIND_LABELS } from "../places/groups.ts";
import type { City } from "./types.ts";

export const CAFE_KINDS = Object.keys(KIND_LABELS);
export const FORMAT_KEYS: Record<string, string> = { кофе: "coffee", завтраки: "breakfast", обед: "lunch", ужин: "dinner", аперитив: "aperitivo", десерты: "dessert" };
export type CafeData = { name: string; address: string | null; website: string | null; kind_detail: string; format: string[]; price_tier: number | null; source_note: string };
export type CafeFile = { city: City; venues: CafeData[] };

export function validateCafe(v: CafeData): string[] {
  const bad: string[] = [];
  const at = v.name ?? "(no name)";
  if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 120 || /[<>]/.test(v.name)) bad.push(`${at}: name must be 1-120 chars without HTML`);
  if (v.address !== null && (typeof v.address !== "string" || !v.address.trim() || v.address.length > 200 || /[<>]/.test(v.address))) bad.push(`${at}: address must be null or 1-200 chars without HTML`);
  if (v.website !== null && (typeof v.website !== "string" || !/^https?:\/\/[^\s<>"]+$/.test(v.website))) bad.push(`${at}: website must be null or an http(s) link`);
  if (!CAFE_KINDS.includes(v.kind_detail)) bad.push(`${at}: bad kind_detail ${v.kind_detail}`);
  if (!Array.isArray(v.format) || v.format.some((f) => !(f in FORMAT_KEYS))) bad.push(`${at}: format must be a list of ${Object.keys(FORMAT_KEYS).join("|")}`);
  if (v.price_tier !== null) bad.push(`${at}: price_tier must stay null (it is never invented)`);
  if (typeof v.source_note !== "string" || !v.source_note.trim()) bad.push(`${at}: source_note is required`);
  return bad;
}
export function validateCafeFile(f: CafeFile): string[] {
  const bad: string[] = [];
  if (!["parma", "milano", "bologna"].includes(f.city)) bad.push(`bad city ${f.city}`);
  const seen = new Map<string, CafeData>();
  for (const v of f.venues) {
    bad.push(...validateCafe(v));
    if (typeof v.name !== "string") continue;
    const prev = seen.get(nameKey(v.name));
    if (prev && sameVenue(prev, v)) bad.push(`${v.name}: duplicate of ${prev.name}`);
    seen.set(nameKey(v.name), v);
  }
  return bad;
}

export type CafeOutcome = { name: string; action: "created" | "updated" | "unchanged" | "skipped"; matched?: string; reason?: string };
type Row = { id: string; name: string; type: string; address: string | null; website: string | null; kind_detail: string | null; format: string[]; source_note: string | null };

/** Insert or merge one café. Matched by normalized name (and by address when both have one) against EVERY venue of the city: a place that is
 *  already a club or a museum is not duplicated; it is reported as skipped. */
export async function upsertCafe(q: Queryable, city: City, v: CafeData): Promise<CafeOutcome> {
  const rows = (await q.query("SELECT id, name, type, address, website, kind_detail, format, source_note FROM venues WHERE city = $1", [city])).rows as Row[];
  const key = nameKey(v.name);
  const hit = rows.find((r) => nameKey(r.name) === key && sameVenue(r, v));
  const format = [...new Set(v.format.map((f) => FORMAT_KEYS[f]))];
  if (!hit) {
    const taken = rows.find((r) => r.name.toLowerCase() === v.name.toLowerCase());
    if (taken) return { name: v.name, action: "skipped", matched: taken.name, reason: "same name, other address" };
    await q.query(
      `INSERT INTO venues (city, name, type, address, website, kind_detail, format, price_tier, source_note) VALUES ($1,$2,'cafe',$3,$4,$5,$6,NULL,$7)`,
      [city, v.name, v.address, v.website, v.kind_detail, format, v.source_note],
    );
    return { name: v.name, action: "created" };
  }
  if (hit.type !== "cafe") return { name: v.name, action: "skipped", matched: hit.name, reason: `already a venue of type ${hit.type}` };
  // the file's values win where it has them; a null in the file never erases what the row has
  const next = { address: v.address ?? hit.address, website: v.website ?? hit.website, format: format.length ? format : hit.format };
  if (next.address === hit.address && next.website === hit.website && v.kind_detail === hit.kind_detail && next.format.join() === hit.format.join()) return { name: v.name, action: "unchanged", matched: hit.name };
  await q.query("UPDATE venues SET address = $2, website = $3, kind_detail = $4, format = $5, source_note = COALESCE(source_note, $6) WHERE id = $1", [hit.id, next.address, next.website, v.kind_detail, next.format, v.source_note]);
  return { name: v.name, action: "updated", matched: hit.name };
}

export async function seedCafes(q: Queryable, f: CafeFile) {
  const bad = validateCafeFile(f);
  if (bad.length) throw new Error("cafe data invalid:\n" + bad.join("\n"));
  const out = { total: f.venues.length, created: 0, updated: 0, unchanged: 0, skipped: [] as { file: string; existing: string; reason: string }[] };
  for (const v of f.venues) {
    const r = await upsertCafe(q, f.city, v);
    if (r.action === "skipped") out.skipped.push({ file: v.name, existing: r.matched!, reason: r.reason! });
    else out[r.action]++;
  }
  return out;
}

/** Every data/cafes_<city>.json in a directory (sorted by city); each file is validated before anything is written. */
export function loadCafeFiles(dir: string): CafeFile[] {
  return readdirSync(dir).filter((f) => /^cafes_[a-z]+\.json$/.test(f)).sort().map((f) => {
    const file = JSON.parse(readFileSync(join(dir, f), "utf8")) as CafeFile;
    if (f !== `cafes_${file.city}.json`) throw new Error(`${f}: the file name must match its city (${file.city})`);
    return file;
  });
}
export async function seedAllCafes(q: Queryable, dir: string) {
  const files = loadCafeFiles(dir);
  const bad = files.flatMap(validateCafeFile);
  if (bad.length) throw new Error("cafe data invalid:\n" + bad.join("\n")); // nothing is written when any file is wrong
  const out: Record<string, Awaited<ReturnType<typeof seedCafes>>> = {};
  for (const f of files) out[f.city] = await seedCafes(q, f);
  return out;
}
