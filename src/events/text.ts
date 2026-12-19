// Text normalisation, similarity and fingerprints used to find the same event in different sources.
//
// TODO (yours to tune): STOPWORDS_COMMON / STOPWORDS_TITLE / STOPWORDS_PLACE below, the two normalize_* functions,
// and the similarity() rules. Everything else (merge thresholds, tests) calls these, so edits here take effect everywhere.
import { romeDate } from "./time.ts";

// Words that carry no identity. Italian articles/prepositions + a few English ones.
export const STOPWORDS_COMMON = new Set([
  "il", "lo", "la", "i", "gli", "le", "un", "uno", "una", "l",
  "di", "del", "dello", "della", "dei", "degli", "delle", "d",
  "a", "al", "allo", "alla", "ai", "agli", "alle", "da", "dal", "dalla", "dai", "in", "nel", "nella", "nei", "su", "sul", "sulla",
  "e", "ed", "o", "con", "per", "tra", "fra", "the", "of", "and", "at",
]);
// Extra words dropped from titles only (they are everywhere and say nothing).
export const STOPWORDS_TITLE = new Set(["ore", "serata", "evento", "spettacolo", "parma"]);
// Extra words dropped from place names only: "Teatro Regio" and "Regio" are the same place.
export const STOPWORDS_PLACE = new Set(["teatro", "sala", "spazio", "auditorium", "palazzo", "parma", "casa", "piazza", "via", "viale", "museo", "fondazione"]);

const strip = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // accents: è -> e
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9а-яё]+/g, " "); // punctuation -> space (keeps Cyrillic)

function tokens(s: string, extra: Set<string>): string[] {
  return strip(s)
    .split(" ")
    .filter((t) => t && !STOPWORDS_COMMON.has(t) && !extra.has(t));
}

export const normalize_title = (s: string) => tokens(cleanTitle(s), STOPWORDS_TITLE).join(" ");
export const normalize_place = (s: string) => tokens(s, STOPWORDS_PLACE).join(" ");

// Press titles often start with the date: "19 e 20/12 - People, Places & Things", "20/12 - Mercatini". Remove it for display.
export function cleanTitle(raw: string): string {
  return raw
    .replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "’").replace(/&quot;|&#8220;|&#8221;/g, '"')
    .replace(/^\s*(?:\d{1,2}\s*(?:e|,|-|–)\s*)*\d{1,2}\s*\/\s*\d{1,2}(?:\s*(?:e|-|–)\s*\d{1,2}\s*\/\s*\d{1,2})?\s*[-–:|]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- similarity ---------------------------------------------------------------

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

// Sørensen–Dice on character bigrams: 1 = identical, 0 = nothing in common.
export function dice(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  let hit = 0;
  for (const [g, n] of A) hit += Math.min(n, B.get(g) ?? 0);
  return (2 * hit) / (a.length - 1 + (b.length - 1));
}

// Title similarity on normalised titles. If one title's words are all inside the other (at least 2 words),
// we treat it as a likely match: "People Places Things" vs "People Places Things Duncan Macmillan".
export function similarity(a: string, b: string): number {
  const na = normalize_title(a), nb = normalize_title(b);
  let s = dice(na, nb);
  const ta = new Set(na.split(" ").filter(Boolean)), tb = new Set(nb.split(" ").filter(Boolean));
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  if (small.size >= 2 && [...small].every((t) => big.has(t))) s = Math.max(s, 0.85);
  return s;
}

// Same place: equal after normalisation, or one is contained in the other ("Regio" / "Regio Parma").
export function samePlace(a: string, b: string): boolean {
  const na = normalize_place(a), nb = normalize_place(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  return na.includes(nb) || nb.includes(na);
}

export const fingerprint = (title: string, place: string, start: Date) => `${normalize_title(title)}|${normalize_place(place)}|${romeDate(start)}`;

// Thresholds from the brief. >= MERGE: same event. REVIEW..MERGE: keep one, flag for a human. Below: different events.
export const MERGE_AT = 0.8;
export const REVIEW_AT = 0.6;
