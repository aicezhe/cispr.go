// Price text -> structured price. A price is never invented: if the text does not say, the answer is "unknown".
import type { PriceType } from "./types.ts";

export type Price = { type: PriceType; from: number | null; to: number | null; reduced?: number | null; weekend?: number | null };
const UNKNOWN: Price = { type: "unknown", from: null, to: null };

const NUM = "(\\d{1,4}(?:[.,]\\d{1,2})?)";
const BEFORE = new RegExp(`(?:€|eur(?:o)?\\b)\\s*${NUM}`, "gi"); // "€12", "euro 12"
const AFTER = new RegExp(`${NUM}\\s*(?:€|eur(?:o)?\\b)`, "gi"); // "12 euro", "10€"
const FREE = /gratuit[oa]|ingresso\s+libero|entrata\s+libera|a\s+ingresso\s+libero|free\s+(?:entry|admission)|\bfree\b/i;

const toNum = (s: string) => Number(s.replace(",", "."));

export function parsePrice(text: string | null | undefined): Price {
  if (!text) return UNKNOWN;
  // "feriale € 13; festivo € 15" / "€13, sabato e domenica €15": the weekend price is kept apart too
  const wk = text.match(new RegExp(`(?:festiv\\p{L}*|prefestiv\\p{L}*|weekend|sabato\\s+e\\s+domenica|sab\\.?\\s*e\\s*dom\\.?)\\s*:?\\s*(?:(?:€|eur(?:o)?)\\s*)?${NUM}`, "iu"));
  if (wk) {
    const weekend = toNum(wk[1]);
    const rest = text.replace(wk[0], " ").replace(/feriali?|infrasettimanal\p{L}*/giu, " ");
    const base = parsePrice(rest);
    if (base.type === "paid" && base.from !== null && base.from > 0 && weekend > 0) return { ...base, to: base.to === null ? null : base.from, weekend };
  }
  // "intero € 8; ridotto € 5": a labelled reduced price is kept apart from the full one, never folded into a range
  const red = text.match(new RegExp(`(?:ridott[oa]|rid\\.|reduced|concession)\\s*:?\\s*(?:(?:€|eur(?:o)?)\\s*)?${NUM}`, "i")) ?? text.match(new RegExp(`${NUM}\\s*(?:€|eur(?:o)?)?\\s*(?:ridott[oa]|reduced)`, "i"));
  if (red) {
    const reduced = toNum(red[1]);
    const rest = text.replace(red[0], " ");
    const full = parsePrice(rest);
    if (full.type === "paid" && full.from !== null && full.from > 0 && reduced > 0) return { ...full, type: "paid", from: full.from, to: full.to === null ? null : full.from, reduced };
  }
  const nums: number[] = [];
  for (const re of [BEFORE, AFTER]) for (const m of text.matchAll(re)) nums.push(toNum(m[1]));
  const paid = nums.filter((n) => n > 0);
  if (paid.length) {
    // "da 10 euro" / "a partire da €10" = open-ended: to = null. A single plain price: from = to. A list: min..max.
    const openEnded = /(?:\bda|a\s+partire\s+da|\bfrom)\s*(?:(?:€|eur(?:o)?)\s*)?\d/i.test(text);
    return { type: "paid", from: Math.min(...paid), to: openEnded ? null : Math.max(...paid) };
  }
  if (nums.length && nums.every((n) => n === 0)) return { type: "free", from: null, to: null };
  if (FREE.test(text)) return { type: "free", from: null, to: null };
  return UNKNOWN;
}
