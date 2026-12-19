// schema.org Event in JSON-LD -> RawItem[]. Used by sources that publish structured data.
import { decodeEntities, ldJsonBlocks } from "../html.ts";
import type { RawItem } from "../types.ts";

type Obj = Record<string, unknown>;
const asArr = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? decodeEntities(v.trim()) : null);
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function flatten(node: unknown, out: Obj[]) {
  if (Array.isArray(node)) return node.forEach((n) => flatten(n, out));
  if (!isObj(node)) return;
  out.push(node);
  if (node["@graph"]) flatten(node["@graph"], out);
}

const isEventType = (t: unknown) => asArr(t).some((x) => typeof x === "string" && /^(?:[A-Za-z]+)?Event$/.test(x) && x !== "event");

function priceText(o: Obj): string | null {
  if (o.isAccessibleForFree === true) return "gratuito";
  const parts: string[] = [];
  for (const off of asArr(o.offers).filter(isObj)) {
    const cur = str(off.priceCurrency) ?? "EUR";
    const sym = cur === "EUR" ? "€" : cur;
    const price = off.price ?? off.lowPrice;
    if (price === undefined || price === null || price === "") continue;
    const n = Number(String(price).replace(",", "."));
    if (!Number.isFinite(n)) continue;
    parts.push(n === 0 ? "gratuito" : off.lowPrice !== undefined && off.price === undefined ? `da ${sym}${n}` : `${sym}${n}`);
  }
  return parts.length ? parts.join(", ") : null;
}

function place(loc: unknown): { name: string | null; address: string | null } {
  const l = asArr(loc).find(isObj);
  if (!l) return { name: str(loc), address: null };
  const a = l.address;
  const address = isObj(a) ? [str(a.streetAddress), str(a.addressLocality)].filter(Boolean).join(", ") || null : str(a);
  return { name: str(l.name), address };
}

// A node typed "event" (lowercase, as some WordPress SEO plugins emit) or without startDate is NOT an event listing:
// its dates are publication dates. Only real schema.org Event types with a startDate are returned.
export function extractJsonLdEvents(html: string, pageUrl: string): RawItem[] {
  const nodes: Obj[] = [];
  for (const b of ldJsonBlocks(html)) flatten(b, nodes);
  const items: RawItem[] = [];
  for (const n of nodes) {
    if (!isEventType(n["@type"])) continue;
    const start = str(n.startDate);
    const title = str(n.name);
    if (!start || !title) continue;
    if (typeof n.eventStatus === "string" && /Cancelled|Postponed/i.test(n.eventStatus)) continue;
    const p = place(n.location);
    items.push({
      title,
      start,
      end: str(n.endDate),
      place: p.name,
      address: p.address,
      priceText: priceText(n),
      url: str(n.url),
      description: str(n.description),
      sourceUrl: pageUrl,
    });
  }
  return items;
}
