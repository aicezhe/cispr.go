// Sports sections and clubs as venues (type 'sport'): data/sports_<city>.json -> venues. Only name, address, website, kind_detail, outside_city (+ source_note).
// No prices, schedules, ratings, descriptions or photos. One-off events (a salsa night) are not seeded: they go through /addrecurring or /suggest.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "./db.ts";
import { nameKey, sameVenue } from "./clubs.ts";
import type { City } from "./types.ts";

export const SPORT_KINDS = ["university_cus", "climbing", "run_club", "facility", "tennis", "dance", "billiards", "bowling", "martial_arts", "swimming", "team", "padel", "squash", "yoga_pilates"] as const;
export const SPORT_KIND_LABEL: Record<string, string> = {
  university_cus: "университетский спорт (CUS)", climbing: "скалодром", run_club: "беговой клуб", facility: "спортивный комплекс", tennis: "теннис", dance: "танцы", billiards: "бильярд",
  bowling: "боулинг", martial_arts: "единоборства", swimming: "бассейн", team: "командные игры", padel: "падел", squash: "сквош", yoga_pilates: "йога и пилатес",
};
/** /suggest «Спорт» -> the kind of the venue it becomes (the suggestion's own sport list is shorter). */
export const SUGGEST_SPORT_TO_KIND: Record<string, string | null> = { run: "run_club", gym: "facility", pool: "swimming", climbing: "climbing", tennis: "tennis", football: "team", other: null };
export type SportData = { name: string; address: string | null; website: string | null; kind_detail: string | null; outside_city: boolean; source_note: string; members_only?: boolean };
export type SportFile = { city: City; venues: SportData[] };

export function validateSport(v: SportData): string[] {
  const bad: string[] = [];
  const at = v.name ?? "(no name)";
  if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 120 || /[<>]/.test(v.name)) bad.push(`${at}: name must be 1-120 chars without HTML`);
  if (v.address !== null && (typeof v.address !== "string" || !v.address.trim() || v.address.length > 200 || /[<>]/.test(v.address))) bad.push(`${at}: address must be null or 1-200 chars without HTML`);
  if (v.website !== null && (typeof v.website !== "string" || !/^https:\/\/[^\s<>"]+$/.test(v.website))) bad.push(`${at}: website must be null or an https link`);
  if (v.kind_detail !== null && !(SPORT_KINDS as readonly string[]).includes(v.kind_detail)) bad.push(`${at}: kind_detail must be null or ${SPORT_KINDS.join("|")}`);
  if (typeof v.outside_city !== "boolean") bad.push(`${at}: outside_city must be true or false`);
  if (v.members_only !== undefined && typeof v.members_only !== "boolean") bad.push(`${at}: members_only must be true or false`);
  if (typeof v.source_note !== "string" || !v.source_note.trim() || v.source_note.length > 200) bad.push(`${at}: source_note is required (1-200 chars)`);
  const extra = Object.keys(v).filter((k) => !["name", "address", "website", "kind_detail", "outside_city", "source_note", "members_only"].includes(k));
  if (extra.length) bad.push(`${at}: unexpected fields ${extra.join(", ")} (only name, address, website, kind_detail, outside_city, source_note are stored)`);
  return bad;
}
export function validateSportFile(f: SportFile): string[] {
  const bad: string[] = [];
  if (!["parma", "milano", "bologna"].includes(f.city)) bad.push(`bad city ${f.city}`);
  const seen = new Map<string, SportData>();
  for (const v of f.venues) {
    bad.push(...validateSport(v));
    if (typeof v.name !== "string") continue;
    const prev = seen.get(nameKey(v.name));
    if (prev && sameVenue(prev, v)) bad.push(`${v.name}: duplicate of ${prev.name}`);
    seen.set(nameKey(v.name), v);
  }
  return bad;
}

export type SportOutcome = { name: string; action: "created" | "updated" | "unchanged" | "skipped"; matched?: string; reason?: string };
type Row = { id: string; name: string; type: string; address: string | null; website: string | null; kind_detail: string | null; outside_city: boolean; source_note: string | null; members_only: boolean };

/** Insert or merge one place; matched by normalized name (and address when both have one) against every venue of the city. */
export async function upsertSport(q: Queryable, city: City, v: SportData): Promise<SportOutcome> {
  const rows = (await q.query("SELECT id, name, type, address, website, kind_detail, outside_city, source_note, members_only FROM venues WHERE city = $1", [city])).rows as Row[];
  const hit = rows.find((r) => nameKey(r.name) === nameKey(v.name) && sameVenue(r, v));
  if (!hit) {
    const taken = rows.find((r) => r.name.toLowerCase() === v.name.toLowerCase());
    if (taken) return { name: v.name, action: "skipped", matched: taken.name, reason: "same name, other address" };
    await q.query("INSERT INTO venues (city, name, type, address, website, kind_detail, outside_city, source_note, members_only) VALUES ($1,$2,'sport',$3,$4,$5,$6,$7,$8)", [city, v.name, v.address, v.website, v.kind_detail, v.outside_city, v.source_note, v.members_only === true]);
    return { name: v.name, action: "created" };
  }
  if (hit.type !== "sport") return { name: v.name, action: "skipped", matched: hit.name, reason: `already a venue of type ${hit.type}` };
  const next = { address: v.address ?? hit.address, website: v.website ?? hit.website, kind: v.kind_detail ?? hit.kind_detail, members: hit.members_only || v.members_only === true }; // a null in the file never erases
  if (next.address === hit.address && next.website === hit.website && next.kind === hit.kind_detail && v.outside_city === hit.outside_city && next.members === hit.members_only) return { name: v.name, action: "unchanged", matched: hit.name };
  await q.query("UPDATE venues SET address = $2, website = $3, kind_detail = $4, outside_city = $5, source_note = COALESCE(source_note, $6), members_only = $7 WHERE id = $1", [hit.id, next.address, next.website, next.kind, v.outside_city, v.source_note, next.members]);
  return { name: v.name, action: "updated", matched: hit.name };
}

export async function seedSports(q: Queryable, f: SportFile) {
  const bad = validateSportFile(f);
  if (bad.length) throw new Error("sports data invalid:\n" + bad.join("\n"));
  const out = { total: f.venues.length, created: 0, updated: 0, unchanged: 0, skipped: [] as { file: string; existing: string; reason: string }[] };
  for (const v of f.venues) {
    const r = await upsertSport(q, f.city, v);
    if (r.action === "skipped") out.skipped.push({ file: v.name, existing: r.matched!, reason: r.reason! });
    else out[r.action]++;
  }
  return out;
}

/** Every data/sports_<city>.json in a directory; all files are validated before anything is written. */
export function loadSportFiles(dir: string): SportFile[] {
  return readdirSync(dir).filter((f) => /^sports_[a-z]+\.json$/.test(f)).sort().map((f) => {
    const file = JSON.parse(readFileSync(join(dir, f), "utf8")) as SportFile;
    if (f !== `sports_${file.city}.json`) throw new Error(`${f}: the file name must match its city (${file.city})`);
    return file;
  });
}
export async function seedAllSports(q: Queryable, dir: string) {
  const files = loadSportFiles(dir);
  const bad = files.flatMap(validateSportFile);
  if (bad.length) throw new Error("sports data invalid:\n" + bad.join("\n"));
  const out: Record<string, Awaited<ReturnType<typeof seedSports>>> = {};
  for (const f of files) out[f.city] = await seedSports(q, f);
  return out;
}

// ---- /addvenue Name | address | site | sport[:kind] | outside | city
export function parseAddSport(text: string): { ok: true; city: City; place: SportData } | { ok: false; error: string } | null {
  const parts = text.replace(/^\/\S+\s*/, "").split("|").map((s) => s.trim());
  const m = (parts[3] ?? "").toLowerCase().match(/^sport(?::(\w+))?$/);
  if (!m) return null;
  const dash = (s: string | undefined) => (!s || s === "-" ? null : s);
  const c = (parts[5] ?? "").toLowerCase();
  const city = (c === "milano" || c === "bologna" ? c : "parma") as City;
  const place: SportData = { name: parts[0], address: dash(parts[1]), website: dash(parts[2]), kind_detail: m[1] ?? null, outside_city: /\boutside\b/i.test(parts[4] ?? ""), source_note: "added with /addvenue" };
  const bad = validateSport(place);
  return bad.length ? { ok: false, error: `Не сохранено: ${bad.join("; ")}` } : { ok: true, city, place };
}
