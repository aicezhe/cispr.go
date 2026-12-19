// Walking places as venues (type 'walk'): data/walks_<city>.json -> venues. Only name, kind_detail, start_point (nullable; for a church it is its address); free = true, NULL for churches.
// No descriptions, photos, durations, ratings, distances or coordinates.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "./db.ts";
import { nameKey } from "./clubs.ts";
import { CITY_NOMINATIVE } from "./format.ts";
import type { City } from "./types.ts";

/** Russian names of the walk kinds, shown on cards. */
export const WALK_KIND_LABEL: Record<string, string> = { park: "парк", route: "маршрут", viewpoint: "смотровая точка", canal: "каналы и набережные", square: "площадь", church: "церковь" };
/** A plain maps search for "<name>, <city>" (https; no coordinates are stored and nothing is fetched). */
export const walkMapUrl = (name: string, city: City) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${CITY_NOMINATIVE[city]}`)}`;
export const WALK_KINDS = ["park", "route", "viewpoint", "canal", "square", "church"] as const;
/** free: true for walks; null (unknown) for churches. Nothing about prices or hours is stored. */
export const freeFor = (kind: string): boolean | null => (kind === "church" ? null : true);
export type WalkData = { name: string; kind_detail: string; start_point: string | null };
export type WalkFile = { city: City; venues: WalkData[] };

export function validateWalk(v: WalkData): string[] {
  const bad: string[] = [];
  const at = v.name ?? "(no name)";
  if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 120 || /[<>]/.test(v.name)) bad.push(`${at}: name must be 1-120 chars without HTML`);
  if (!(WALK_KINDS as readonly string[]).includes(v.kind_detail)) bad.push(`${at}: kind_detail must be ${WALK_KINDS.join("|")}`);
  if (v.start_point !== null && (typeof v.start_point !== "string" || !v.start_point.trim() || v.start_point.length > 120 || /[<>]/.test(v.start_point))) bad.push(`${at}: start_point must be null or 1-120 chars without HTML`);
  const extra = Object.keys(v).filter((k) => !["name", "kind_detail", "start_point"].includes(k));
  if (extra.length) bad.push(`${at}: unexpected fields ${extra.join(", ")} (only name, kind_detail, start_point are stored)`);
  return bad;
}
export function validateWalkFile(f: WalkFile): string[] {
  const bad: string[] = [];
  if (!["parma", "milano", "bologna"].includes(f.city)) bad.push(`bad city ${f.city}`);
  const seen = new Set<string>();
  for (const v of f.venues) {
    bad.push(...validateWalk(v));
    if (typeof v.name !== "string") continue;
    if (seen.has(nameKey(v.name))) bad.push(`${v.name}: duplicate name`);
    seen.add(nameKey(v.name));
  }
  return bad;
}

export type WalkOutcome = { name: string; action: "created" | "updated" | "unchanged" | "skipped"; matched?: string; reason?: string };
type Row = { id: string; name: string; type: string; kind_detail: string | null; start_point: string | null; free: boolean | null };

/** Insert or merge one walking place; matched by normalized name against every venue of the city (names are unique per city). */
export async function upsertWalk(q: Queryable, city: City, v: WalkData): Promise<WalkOutcome> {
  const rows = (await q.query("SELECT id, name, type, kind_detail, start_point, free FROM venues WHERE city = $1", [city])).rows as Row[];
  const hit = rows.find((r) => nameKey(r.name) === nameKey(v.name)) ?? rows.find((r) => r.name.toLowerCase() === v.name.toLowerCase());
  if (!hit) {
    await q.query("INSERT INTO venues (city, name, type, kind_detail, start_point, free) VALUES ($1,$2,'walk',$3,$4,$5)", [city, v.name, v.kind_detail, v.start_point, freeFor(v.kind_detail)]);
    return { name: v.name, action: "created" };
  }
  if (hit.type !== "walk") return { name: v.name, action: "skipped", matched: hit.name, reason: `already a venue of type ${hit.type}` };
  const start = v.start_point ?? hit.start_point; // a null in the file never erases
  if (start === hit.start_point && v.kind_detail === hit.kind_detail && freeFor(v.kind_detail) === hit.free) return { name: v.name, action: "unchanged", matched: hit.name };
  await q.query("UPDATE venues SET kind_detail = $2, start_point = $3, free = $4 WHERE id = $1", [hit.id, v.kind_detail, start, freeFor(v.kind_detail)]);
  return { name: v.name, action: "updated", matched: hit.name };
}

export async function seedWalks(q: Queryable, f: WalkFile) {
  const bad = validateWalkFile(f);
  if (bad.length) throw new Error("walk data invalid:\n" + bad.join("\n"));
  const out = { total: f.venues.length, created: 0, updated: 0, unchanged: 0, skipped: [] as { file: string; existing: string; reason: string }[] };
  for (const v of f.venues) {
    const r = await upsertWalk(q, f.city, v);
    if (r.action === "skipped") out.skipped.push({ file: v.name, existing: r.matched!, reason: r.reason! });
    else out[r.action]++;
  }
  return out;
}

/** Every data/walks_<city>.json in a directory; all files are validated before anything is written. */
export function loadWalkFiles(dir: string): WalkFile[] {
  return readdirSync(dir).filter((f) => /^walks_[a-z]+\.json$/.test(f)).sort().map((f) => {
    const file = JSON.parse(readFileSync(join(dir, f), "utf8")) as WalkFile;
    if (f !== `walks_${file.city}.json`) throw new Error(`${f}: the file name must match its city (${file.city})`);
    return file;
  });
}
export async function seedAllWalks(q: Queryable, dir: string) {
  const files = loadWalkFiles(dir);
  const bad = files.flatMap(validateWalkFile);
  if (bad.length) throw new Error("walk data invalid:\n" + bad.join("\n"));
  const out: Record<string, Awaited<ReturnType<typeof seedWalks>>> = {};
  for (const f of files) out[f.city] = await seedWalks(q, f);
  return out;
}

// ---- /addvenue Name | start point | - | walk[:kind] | | city      ("-" = no start point)
export function parseAddWalk(text: string): { ok: true; city: City; walk: WalkData } | { ok: false; error: string } | null {
  const parts = text.replace(/^\/\S+\s*/, "").split("|").map((s) => s.trim());
  const m = (parts[3] ?? "").toLowerCase().match(/^walk(?::(\w+))?$/);
  if (!m) return null;
  const c = (parts[5] ?? "").toLowerCase();
  const city = (c === "milano" || c === "bologna" ? c : "parma") as City;
  const walk: WalkData = { name: parts[0], kind_detail: m[1] ?? "park", start_point: !parts[1] || parts[1] === "-" ? null : parts[1] };
  const bad = validateWalk(walk);
  return bad.length ? { ok: false, error: `Не сохранено: ${bad.join("; ")}. Формат: /addvenue Название | старт | - | walk:${WALK_KINDS.join("|")} | | город` } : { ok: true, city, walk };
}
