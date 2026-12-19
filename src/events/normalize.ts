// RawItem (loose text from a source) -> NormEvent (validated) or a rejection reason.
// Nothing reaches the events table without passing through here.
import { parsePrice } from "./price.ts";
import { cleanTitle } from "./text.ts";
import { endOfRomeDay, parseLooseIso, startOfRomeDay } from "./time.ts";
import type { Category, City, NormEvent, RawItem, Window } from "./types.ts";

export type SourceCtx = {
  city: City;
  domain: string | null; // "teatroregioparma.it"
  fetchMethod: string;
  defaultPlace?: string | null; // used when the item has no place of its own (a venue's own calendar)
  defaultAddress?: string | null;
  categoryMap?: Record<string, Category>; // source-specific labels -> our categories
};

const CATEGORY_RULES: [RegExp, Category][] = [
  [/mercatin|mercato|fiera|market/i, "market"],
  [/mostra|esposizion|museo|exhibition|galleria/i, "exhibition"],
  [/cinema|film|proiezion|cortometragg/i, "cinema"],
  [/\bdj\b|club|party|discotec|dancefloor|nightlife/i, "club"],
  [/bambin|famigli|ragazzi|kids|family|laboratorio per/i, "family"],
  [/concert|musica|jazz|orchestra|opera lirica|rock|coro|recital|sinfonic|festival organistico/i, "music"],
  [/teatro|spettacol|prosa|danza|balletto|opera|commedia|musical|cabaret|circo/i, "theater"],
  [/sport|corsa|maratona|partita|torneo|calcio|basket|yoga|ginnastica/i, "sport"],
];

export function mapCategory(label: string | null | undefined, extra: string, map?: Record<string, Category>): Category {
  if (label && map) for (const [k, v] of Object.entries(map)) if (k.toLowerCase() === label.trim().toLowerCase()) return v;
  const hay = `${label ?? ""} ${extra}`;
  for (const [re, cat] of CATEGORY_RULES) if (re.test(hay)) return cat;
  return "other";
}

export const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};
const onDomain = (url: string, domain: string) => {
  const h = hostOf(url);
  return !!h && (h === domain || h.endsWith("." + domain));
};

export type Verdict = { ok: true; event: NormEvent } | { ok: false; reason: string };

export function normalizeItem(item: RawItem, src: SourceCtx, win: Window, now = new Date()): Verdict {
  const title = cleanTitle(item.title ?? "");
  if (title.length < 3) return { ok: false, reason: "empty title" };

  const start0 = item.start ? parseLooseIso(item.start) : null;
  if (!start0) return { ok: false, reason: `invalid start date "${item.start}"` };
  let startAt = start0.date;
  // A time that is not in the page text is not trusted ("09:00" defaults): fall back to "time unknown" = all day.
  const allDay = !start0.hasTime || item.allDay === true || item.timeInText === false;
  if (allDay) startAt = startOfRomeDay(startAt);

  let endAt: Date | null = null;
  if (item.end) {
    const e = parseLooseIso(item.end);
    if (!e) return { ok: false, reason: `invalid end date "${item.end}"` };
    endAt = !e.hasTime || allDay ? endOfRomeDay(e.date) : e.date;
    if (endAt < startAt) endAt = null; // a broken end is dropped, the event itself is still valid
  }

  // "No past events": judged by the end of the event (or of its day when it has no end).
  const over = endAt ?? (allDay ? endOfRomeDay(startAt) : new Date(startAt.getTime() + 2 * 3600_000));
  if (over < now) return { ok: false, reason: "event is in the past" };
  if (startAt > win.to || over < win.from) return { ok: false, reason: "outside the requested window" };

  const placeName = (item.place?.trim() || src.defaultPlace || "").trim();
  if (!placeName) return { ok: false, reason: "no place" };

  let url = item.url?.trim() || null;
  if (url && !/^https?:\/\//i.test(url)) url = null;
  if (src.fetchMethod === "html_llm" && src.domain) {
    // LLM output must point at the source's own site; anything else may be hallucinated.
    if (url && !onDomain(url, src.domain)) return { ok: false, reason: `url ${hostOf(url)} is not on ${src.domain}` };
    if (!url && onDomain(item.sourceUrl, src.domain)) url = item.sourceUrl;
  }

  const price = parsePrice(item.priceText);
  const desc = item.description?.replace(/\s+/g, " ").trim() || null;
  return {
    ok: true,
    event: {
      city: src.city,
      title,
      startAt,
      endAt,
      allDay,
      placeName,
      address: item.address?.trim() || src.defaultAddress || null,
      category: mapCategory(item.category, `${title} ${placeName}`, src.categoryMap),
      priceType: price.type,
      priceFrom: price.from,
      priceTo: price.to,
      priceReduced: price.reduced ?? null,
      priceWeekend: price.weekend ?? null,
      url,
      descriptionShort: desc ? (desc.length > 200 ? desc.slice(0, 197).trimEnd() + "…" : desc) : null,
      sourceUrl: item.sourceUrl,
    },
  };
}
