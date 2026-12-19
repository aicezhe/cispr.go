// Teatro Due: the calendar page is built by JavaScript, but the WordPress REST API lists every event page and each
// event page carries a schema.org Event in JSON-LD with the exact start time. So: list -> fetch each page -> JSON-LD.
import type { RawItem } from "../types.ts";
import { extractJsonLdEvents } from "./jsonld.ts";
import { baseUrl, cfg, type Adapter } from "./types.ts";

export type ListEntry = { id: number; date: string; link: string; title: { rendered: string } };
export const parseWpEventList = (json: string): ListEntry[] => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((e) => typeof e?.link === "string") : [];
  } catch {
    return [];
  }
};

export const teatroDueAdapter: Adapter = async (ctx) => {
  const base = baseUrl(ctx);
  const maxEventPages = cfg(ctx, "maxEventPages", 120);
  const links: string[] = [];
  let pages = 0;
  for (let page = 1; page <= cfg(ctx, "maxListPages", 3); page++) {
    const url = `${base}/wp-json/wp/v2/ajde_events?per_page=100&page=${page}&orderby=date&order=desc&_fields=id,date,link,title`;
    const r = await ctx.get(url, "application/json");
    if (!r) break;
    pages++;
    if (r.status !== 200) {
      ctx.notes.push(`${url}: HTTP ${r.status}`);
      break;
    }
    const list = parseWpEventList(r.text);
    links.push(...list.map((e) => e.link));
    if (list.length < 100) break;
  }

  const items: RawItem[] = [];
  for (const link of links.slice(0, maxEventPages)) {
    const r = await ctx.get(link);
    if (!r) continue;
    pages++;
    if (r.status !== 200) continue;
    for (const it of extractJsonLdEvents(r.text, link)) {
      // the venue name is "Spazio Grande"/"Sala Pasolini": keep it together with the theatre so places match other sources
      items.push({ ...it, place: it.place ? `Teatro Due (${it.place})` : null });
    }
  }
  if (links.length > maxEventPages) ctx.notes.push(`only the newest ${maxEventPages} of ${links.length} event pages were read`);
  return { items, pages };
};
