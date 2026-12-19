// Cinemas as venues (type 'cinema'): data/cinemas_<city>.json -> venues. Only name, address, website, kind_detail. No showtimes, posters, ratings or texts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "./db.ts";
import { nameKey, sameVenue } from "./clubs.ts";
import type { City } from "./types.ts";

export const CINEMA_KINDS = ["multiplex", "arthouse", "cineteca", "chain"] as const;
export const CINEMA_KIND_LABEL: Record<string, string> = { multiplex: "мультиплекс", arthouse: "арт-хаус", cineteca: "синематека", chain: "сеть" };
export type CinemaData = { name: string; address: string | null; website: string | null; kind_detail: string | null };
export type CinemaFile = { city: City; venues: CinemaData[] };

export function validateCinema(v: CinemaData): string[] {
  const bad: string[] = [];
  const at = v.name ?? "(no name)";
  if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 120 || /[<>]/.test(v.name)) bad.push(`${at}: name must be 1-120 chars without HTML`);
  if (v.address !== null && (typeof v.address !== "string" || !v.address.trim() || v.address.length > 200 || /[<>]/.test(v.address))) bad.push(`${at}: address must be null or 1-200 chars without HTML`);
  if (v.website !== null && (typeof v.website !== "string" || !/^https:\/\/[^\s<>"]+$/.test(v.website))) bad.push(`${at}: website must be null or an https link`);
  if (v.kind_detail !== null && !(CINEMA_KINDS as readonly string[]).includes(v.kind_detail)) bad.push(`${at}: kind_detail must be null or ${CINEMA_KINDS.join("|")}`);
  const extra = Object.keys(v).filter((k) => !["name", "address", "website", "kind_detail"].includes(k));
  if (extra.length) bad.push(`${at}: unexpected fields ${extra.join(", ")} (only name, address, website, kind_detail are stored)`);
  return bad;
}
export function validateCinemaFile(f: CinemaFile): string[] {
  const bad: string[] = [];
  if (!["parma", "milano", "bologna"].includes(f.city)) bad.push(`bad city ${f.city}`);
  const seen = new Map<string, CinemaData>();
  for (const v of f.venues) {
    bad.push(...validateCinema(v));
    if (typeof v.name !== "string") continue;
    const prev = seen.get(nameKey(v.name));
    if (prev && sameVenue(prev, v)) bad.push(`${v.name}: duplicate of ${prev.name}`);
    seen.set(nameKey(v.name), v);
  }
  return bad;
}

export type CinemaOutcome = { name: string; action: "created" | "updated" | "unchanged" | "skipped"; matched?: string; reason?: string };
type Row = { id: string; name: string; type: string; address: string | null; website: string | null; kind_detail: string | null };

/** Insert or merge one cinema; matched by normalized name (and address when both have one) against every venue of the city. */
export async function upsertCinema(q: Queryable, city: City, v: CinemaData): Promise<CinemaOutcome> {
  const rows = (await q.query("SELECT id, name, type, address, website, kind_detail FROM venues WHERE city = $1", [city])).rows as Row[];
  const hit = rows.find((r) => nameKey(r.name) === nameKey(v.name) && sameVenue(r, v));
  if (!hit) {
    const taken = rows.find((r) => r.name.toLowerCase() === v.name.toLowerCase());
    if (taken) return { name: v.name, action: "skipped", matched: taken.name, reason: "same name, other address" };
    await q.query("INSERT INTO venues (city, name, type, address, website, kind_detail) VALUES ($1,$2,'cinema',$3,$4,$5)", [city, v.name, v.address, v.website, v.kind_detail]);
    return { name: v.name, action: "created" };
  }
  if (hit.type !== "cinema") return { name: v.name, action: "skipped", matched: hit.name, reason: `already a venue of type ${hit.type}` };
  const next = { address: v.address ?? hit.address, website: v.website ?? hit.website, kind: v.kind_detail ?? hit.kind_detail }; // a null in the file never erases
  if (next.address === hit.address && next.website === hit.website && next.kind === hit.kind_detail) return { name: v.name, action: "unchanged", matched: hit.name };
  await q.query("UPDATE venues SET address = $2, website = $3, kind_detail = $4 WHERE id = $1", [hit.id, next.address, next.website, next.kind]);
  return { name: v.name, action: "updated", matched: hit.name };
}

export async function seedCinemas(q: Queryable, f: CinemaFile) {
  const bad = validateCinemaFile(f);
  if (bad.length) throw new Error("cinema data invalid:\n" + bad.join("\n"));
  const out = { total: f.venues.length, created: 0, updated: 0, unchanged: 0, skipped: [] as { file: string; existing: string; reason: string }[] };
  for (const v of f.venues) {
    const r = await upsertCinema(q, f.city, v);
    if (r.action === "skipped") out.skipped.push({ file: v.name, existing: r.matched!, reason: r.reason! });
    else out[r.action]++;
  }
  return out;
}

/** Every data/cinemas_<city>.json in a directory; all files are validated before anything is written. */
export function loadCinemaFiles(dir: string): CinemaFile[] {
  return readdirSync(dir).filter((f) => /^cinemas_[a-z]+\.json$/.test(f)).sort().map((f) => {
    const file = JSON.parse(readFileSync(join(dir, f), "utf8")) as CinemaFile;
    if (f !== `cinemas_${file.city}.json`) throw new Error(`${f}: the file name must match its city (${file.city})`);
    return file;
  });
}
export async function seedAllCinemas(q: Queryable, dir: string) {
  const files = loadCinemaFiles(dir);
  const bad = files.flatMap(validateCinemaFile);
  if (bad.length) throw new Error("cinema data invalid:\n" + bad.join("\n"));
  const out: Record<string, Awaited<ReturnType<typeof seedCinemas>>> = {};
  for (const f of files) out[f.city] = await seedCinemas(q, f);
  return out;
}

// ---- /addvenue Name | address | site | cinema[:kind] | | city
export function parseAddCinema(text: string): { ok: true; city: City; cinema: CinemaData } | { ok: false; error: string } | null {
  const parts = text.replace(/^\/\S+\s*/, "").split("|").map((s) => s.trim());
  const m = (parts[3] ?? "").toLowerCase().match(/^cinema(?::(\w+))?$/);
  if (!m) return null; // not a cinema: the club parser handles it
  const dash = (s: string | undefined) => (!s || s === "-" ? null : s);
  const c = (parts[5] ?? "").toLowerCase();
  const city = (c === "milano" || c === "bologna" ? c : "parma") as City;
  const cinema: CinemaData = { name: parts[0], address: dash(parts[1]), website: dash(parts[2]), kind_detail: m[1] ?? null };
  const bad = validateCinema(cinema);
  return bad.length ? { ok: false, error: `Не сохранено: ${bad.join("; ")}` } : { ok: true, city, cinema };
}
