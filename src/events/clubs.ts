// Night clubs as venues (type 'club'): data/clubs_<city>.json -> venues, and /addvenue by hand.
// Only what the brief says: name, address, website, what kind of club, Arci membership, outside the city. No hours, prices, door policy.
import type { Queryable } from "./db.ts";
import { norm } from "./query.ts";
import type { City } from "./types.ts";

export const KIND_DETAILS = ["disco", "techno", "live", "arci", "jazz", "dinner_club", "restaurant_disco", "cultural_center"] as const;
export type KindDetail = (typeof KIND_DETAILS)[number];
export const KIND_LABEL: Record<KindDetail, string> = {
  disco: "дискотека", techno: "техно-клуб", live: "живая музыка", arci: "клуб AICS/Arci", jazz: "джаз-клуб", dinner_club: "dinner club", restaurant_disco: "ресторан-дискотека", cultural_center: "культурный центр",
};
export type ClubData = { name: string; aliases?: string[]; address: string | null; website: string | null; kind_detail: KindDetail; members_only: boolean; outside_city: boolean };
export type ClubFile = { city: City; venues: ClubData[] };

/** Name key for dedupe: case, accents, punctuation, spaces and a leading article do not matter. */
export const nameKey = (s: string) => nameKeyRaw(s) || norm(s);
const nameKeyRaw = (s: string) => norm(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/['’`".,!&()-]/g, " ").replace(/\b(il|la|lo|the|club|disco|discoteca)\b/g, " ").replace(/\s+/g, " ").trim();
const STREET_WORDS = /\b(via|viale|strada|largo|piazza|piazzale|corso|alzaia|vicolo|borgo|str)\b/g;
/** Address key: the street name without its type, plus the house number; city, postal code and province do not matter. */
export function addressKey(a: string | null | undefined): string | null {
  if (!a?.trim()) return null;
  const first = norm(a).normalize("NFD").replace(/[̀-ͯ]/g, "").split(",")[0].replace(/[.'’]/g, " ");
  const m = first.match(/\b(\d+)\s*\/?\s*[a-z]?\b/);
  const num = m?.[1] ?? "";
  const street = (m ? first.slice(0, m.index) : first).replace(STREET_WORDS, " ").replace(/\s+/g, " ").trim(); // the words before the house number
  return `${street}|${num}`;
}

export function validateClub(v: ClubData): string[] {
  const bad: string[] = [];
  const at = v.name ?? "(no name)";
  if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 120 || /[<>]/.test(v.name)) bad.push(`${at}: name must be 1-120 chars without HTML`);
  if (v.address !== null && (typeof v.address !== "string" || !v.address.trim() || v.address.length > 200 || /[<>]/.test(v.address))) bad.push(`${at}: address must be null or 1-200 chars without HTML`);
  if (v.website !== null && (typeof v.website !== "string" || !/^https?:\/\/[^\s<>"]+$/.test(v.website))) bad.push(`${at}: website must be null or an http(s) link`);
  if (!(KIND_DETAILS as readonly string[]).includes(v.kind_detail)) bad.push(`${at}: bad kind_detail ${v.kind_detail}`);
  for (const k of ["members_only", "outside_city"] as const) if (typeof v[k] !== "boolean") bad.push(`${at}: ${k} must be true or false`);
  if (v.aliases !== undefined && (!Array.isArray(v.aliases) || v.aliases.some((x) => typeof x !== "string" || !x.trim()))) bad.push(`${at}: aliases must be a list of names`);
  return bad;
}

export function validateClubFile(f: ClubFile): string[] {
  const bad: string[] = [];
  if (!["parma", "milano", "bologna"].includes(f.city)) bad.push(`bad city ${f.city}`);
  const seen = new Map<string, ClubData>();
  for (const v of f.venues) {
    bad.push(...validateClub(v));
    if (typeof v.name !== "string") continue;
    for (const n of [v.name, ...(v.aliases ?? [])]) {
      const prev = seen.get(nameKey(n));
      if (prev && prev !== v && sameVenue(prev, v)) bad.push(`${v.name}: duplicate of ${prev.name}`);
      seen.set(nameKey(n), v);
    }
  }
  return bad;
}

/** Same normalized name; when both have an address, the addresses must agree too. */
export function sameVenue(a: { address: string | null }, b: { address: string | null }, namesEqual = true): boolean {
  if (!namesEqual) return false;
  const ka = addressKey(a.address), kb = addressKey(b.address);
  return !(ka && kb && ka !== kb);
}

export type ClubOutcome = { name: string; action: "created" | "updated" | "unchanged" | "conflict"; matched?: string };
type Row = { id: string; name: string; aliases: string[]; address: string | null; website: string | null; kind_detail: string | null; members_only: boolean; outside_city: boolean };

/** Insert or merge one club. Existing club rows are matched by normalized name (or alias), and by address when both have one. */
export async function upsertClub(q: Queryable, city: City, v: ClubData): Promise<ClubOutcome> {
  const rows = (await q.query("SELECT id, name, aliases, address, website, kind_detail, members_only, outside_city FROM venues WHERE city = $1 AND type = 'club'", [city])).rows as Row[];
  const mine = new Set([v.name, ...(v.aliases ?? [])].map(nameKey));
  const hit = rows.find((r) => [r.name, ...r.aliases].some((n) => mine.has(nameKey(n))) && sameVenue(r, v));
  if (!hit) {
    // venues are unique by (city, name): the same name at another address cannot be stored next to it, so it is reported, not guessed
    const taken = (await q.query("SELECT name FROM venues WHERE city = $1 AND lower(name) = lower($2)", [city, v.name])).rows[0];
    if (taken) return { name: v.name, action: "conflict", matched: taken.name };
    await q.query(
      `INSERT INTO venues (city, name, type, address, website, kind_detail, members_only, outside_city, aliases) VALUES ($1,$2,'club',$3,$4,$5,$6,$7,$8)`,
      [city, v.name, v.address, v.website, v.kind_detail, v.members_only, v.outside_city, v.aliases ?? []],
    );
    return { name: v.name, action: "created" };
  }
  // the file's values win where it has them; a null in the file never erases what the row already has
  const aliases = [...new Set([...hit.aliases, ...(v.aliases ?? []), ...(nameKey(hit.name) === nameKey(v.name) ? [] : [hit.name])].filter((n) => nameKey(n) !== nameKey(v.name)))];
  const next = { name: v.name, address: v.address ?? hit.address, website: v.website ?? hit.website };
  const same = next.name === hit.name && next.address === hit.address && next.website === hit.website && v.kind_detail === hit.kind_detail && v.members_only === hit.members_only && v.outside_city === hit.outside_city && aliases.join("|") === hit.aliases.join("|");
  if (same) return { name: v.name, action: "unchanged", matched: hit.name };
  await q.query(
    `UPDATE venues SET name = $2, address = $3, website = $4, kind_detail = $5, members_only = $6, outside_city = $7, aliases = $8 WHERE id = $1`,
    [hit.id, next.name, next.address, next.website, v.kind_detail, v.members_only, v.outside_city, aliases],
  );
  return { name: v.name, action: "updated", matched: hit.name };
}

export async function seedClubs(q: Queryable, f: ClubFile): Promise<{ total: number; created: number; updated: number; unchanged: number; conflicts: { file: string; existing: string }[]; merged: { file: string; existing: string }[] }> {
  const bad = validateClubFile(f);
  if (bad.length) throw new Error("club data invalid:\n" + bad.join("\n"));
  const out = { total: f.venues.length, created: 0, updated: 0, unchanged: 0, conflicts: [] as { file: string; existing: string }[], merged: [] as { file: string; existing: string }[] };
  for (const v of f.venues) {
    const r = await upsertClub(q, f.city, v);
    if (r.action === "conflict") { out.conflicts.push({ file: v.name, existing: r.matched! }); continue; }
    out[r.action]++;
    if (r.matched && r.action !== "unchanged") out.merged.push({ file: v.name, existing: r.matched });
  }
  return out;
}

// ---- /addvenue: name | address | website | type | flags   ("-" = none; flags: arci/members, outside)
export const ADDVENUE_USAGE = `Использование: /addvenue Название | адрес | сайт | тип | флаги
Тип: ${KIND_DETAILS.join(", ")}. Флаги (необязательно): members (только для членов AICS/Arci), outside (за городом). «-» вместо адреса или сайта = нет.
Город: Парма, либо добавьте в конец «| | milano». Пример: /addvenue Bebop | Piazza Miodini 10, Felino (PR) | - | disco | outside`;
export function parseAddVenue(text: string): { ok: true; city: City; club: ClubData } | { ok: false; error: string } {
  const parts = text.replace(/^\/\S+\s*/, "").split("|").map((s) => s.trim());
  if (parts.length < 4) return { ok: false, error: ADDVENUE_USAGE };
  const dash = (s: string | undefined) => (!s || s === "-" ? null : s);
  const flags = (parts[4] ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  const city = (parts[5] ?? "").toLowerCase() === "milano" ? "milano" : (parts[5] ?? "").toLowerCase() === "bologna" ? "bologna" : "parma";
  const club: ClubData = { name: parts[0], address: dash(parts[1]), website: dash(parts[2]), kind_detail: parts[3] as KindDetail, members_only: flags.includes("members") || flags.includes("arci"), outside_city: flags.includes("outside") };
  const bad = validateClub(club);
  return bad.length ? { ok: false, error: `Не сохранено: ${bad.join("; ")}` } : { ok: true, city: city as City, club };
}
