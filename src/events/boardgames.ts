// Board-game places as venues (type 'boardgames'): data/boardgames_<city>.json -> venues. Only name, address, website, kind_detail (+ outside_city).
// No ratings, reviews, schedules, descriptions or game counts. Recurring game nights are not seeded (the admin adds them with /addrecurring).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "./db.ts";
import { nameKey, sameVenue } from "./clubs.ts";
import type { City } from "./types.ts";

export const BG_KINDS = ["ludopub", "ludoteca", "association", "library", "shop"] as const;
export const BG_KIND_LABEL: Record<string, string> = { ludopub: "людопаб", ludoteca: "людотека", association: "клуб / ассоциация", library: "библиотека", shop: "магазин" };
/** Kinds that are not a place to sit down and play: cards carry a tag so nobody goes there for a game night. */
export const BG_NOT_PLAY: string[] = ["library", "shop"];
export type BgData = { name: string; address: string | null; website: string | null; kind_detail: string | null; outside_city: boolean };
export type BgFile = { city: City; venues: BgData[] };

export function validateBg(v: BgData): string[] {
  const bad: string[] = [];
  const at = v.name ?? "(no name)";
  if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 120 || /[<>]/.test(v.name)) bad.push(`${at}: name must be 1-120 chars without HTML`);
  if (v.address !== null && (typeof v.address !== "string" || !v.address.trim() || v.address.length > 200 || /[<>]/.test(v.address))) bad.push(`${at}: address must be null or 1-200 chars without HTML`);
  if (v.website !== null && (typeof v.website !== "string" || !/^https:\/\/[^\s<>"]+$/.test(v.website))) bad.push(`${at}: website must be null or an https link`);
  if (v.kind_detail !== null && !(BG_KINDS as readonly string[]).includes(v.kind_detail)) bad.push(`${at}: kind_detail must be null or ${BG_KINDS.join("|")}`);
  if (typeof v.outside_city !== "boolean") bad.push(`${at}: outside_city must be true or false`);
  const extra = Object.keys(v).filter((k) => !["name", "address", "website", "kind_detail", "outside_city"].includes(k));
  if (extra.length) bad.push(`${at}: unexpected fields ${extra.join(", ")} (only name, address, website, kind_detail, outside_city are stored)`);
  return bad;
}
export function validateBgFile(f: BgFile): string[] {
  const bad: string[] = [];
  if (!["parma", "milano", "bologna"].includes(f.city)) bad.push(`bad city ${f.city}`);
  const seen = new Map<string, BgData>();
  for (const v of f.venues) {
    bad.push(...validateBg(v));
    if (typeof v.name !== "string") continue;
    const prev = seen.get(nameKey(v.name));
    if (prev && sameVenue(prev, v)) bad.push(`${v.name}: duplicate of ${prev.name}`);
    seen.set(nameKey(v.name), v);
  }
  return bad;
}

export type BgOutcome = { name: string; action: "created" | "updated" | "unchanged" | "skipped"; matched?: string; reason?: string };
type Row = { id: string; name: string; type: string; address: string | null; website: string | null; kind_detail: string | null; outside_city: boolean };

/** Insert or merge one place; matched by normalized name (and address when both have one) against every venue of the city. */
export async function upsertBg(q: Queryable, city: City, v: BgData): Promise<BgOutcome> {
  const rows = (await q.query("SELECT id, name, type, address, website, kind_detail, outside_city FROM venues WHERE city = $1", [city])).rows as Row[];
  const hit = rows.find((r) => nameKey(r.name) === nameKey(v.name) && sameVenue(r, v));
  if (!hit) {
    const taken = rows.find((r) => r.name.toLowerCase() === v.name.toLowerCase());
    if (taken) return { name: v.name, action: "skipped", matched: taken.name, reason: "same name, other address" };
    await q.query("INSERT INTO venues (city, name, type, address, website, kind_detail, outside_city) VALUES ($1,$2,'boardgames',$3,$4,$5,$6)", [city, v.name, v.address, v.website, v.kind_detail, v.outside_city]);
    return { name: v.name, action: "created" };
  }
  if (hit.type !== "boardgames") return { name: v.name, action: "skipped", matched: hit.name, reason: `already a venue of type ${hit.type}` };
  const next = { address: v.address ?? hit.address, website: v.website ?? hit.website, kind: v.kind_detail ?? hit.kind_detail }; // a null in the file never erases
  if (next.address === hit.address && next.website === hit.website && next.kind === hit.kind_detail && v.outside_city === hit.outside_city) return { name: v.name, action: "unchanged", matched: hit.name };
  await q.query("UPDATE venues SET address = $2, website = $3, kind_detail = $4, outside_city = $5 WHERE id = $1", [hit.id, next.address, next.website, next.kind, v.outside_city]);
  return { name: v.name, action: "updated", matched: hit.name };
}

export async function seedBg(q: Queryable, f: BgFile) {
  const bad = validateBgFile(f);
  if (bad.length) throw new Error("boardgames data invalid:\n" + bad.join("\n"));
  const out = { total: f.venues.length, created: 0, updated: 0, unchanged: 0, skipped: [] as { file: string; existing: string; reason: string }[] };
  for (const v of f.venues) {
    const r = await upsertBg(q, f.city, v);
    if (r.action === "skipped") out.skipped.push({ file: v.name, existing: r.matched!, reason: r.reason! });
    else out[r.action]++;
  }
  return out;
}

/** Every data/boardgames_<city>.json in a directory; all files are validated before anything is written. */
export function loadBgFiles(dir: string): BgFile[] {
  return readdirSync(dir).filter((f) => /^boardgames_[a-z]+\.json$/.test(f)).sort().map((f) => {
    const file = JSON.parse(readFileSync(join(dir, f), "utf8")) as BgFile;
    if (f !== `boardgames_${file.city}.json`) throw new Error(`${f}: the file name must match its city (${file.city})`);
    return file;
  });
}
export async function seedAllBg(q: Queryable, dir: string) {
  const files = loadBgFiles(dir);
  const bad = files.flatMap(validateBgFile);
  if (bad.length) throw new Error("boardgames data invalid:\n" + bad.join("\n"));
  const out: Record<string, Awaited<ReturnType<typeof seedBg>>> = {};
  for (const f of files) out[f.city] = await seedBg(q, f);
  return out;
}

// ---- /addvenue Name | address | site | boardgames[:kind] | outside | city
export function parseAddBg(text: string): { ok: true; city: City; place: BgData } | { ok: false; error: string } | null {
  const parts = text.replace(/^\/\S+\s*/, "").split("|").map((s) => s.trim());
  const m = (parts[3] ?? "").toLowerCase().match(/^boardgames(?::(\w+))?$/);
  if (!m) return null;
  const dash = (s: string | undefined) => (!s || s === "-" ? null : s);
  const c = (parts[5] ?? "").toLowerCase();
  const city = (c === "milano" || c === "bologna" ? c : "parma") as City;
  const place: BgData = { name: parts[0], address: dash(parts[1]), website: dash(parts[2]), kind_detail: m[1] ?? null, outside_city: /\boutside\b/i.test(parts[4] ?? "") };
  const bad = validateBg(place);
  return bad.length ? { ok: false, error: `Не сохранено: ${bad.join("; ")}` } : { ok: true, city, place };
}
