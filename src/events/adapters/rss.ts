// RSS/Atom feeds that publish events with explicit start dates (<ev:startdate>, <startDate>). Plain news feeds have no
// event date, so their items are returned without `start` and rejected downstream ("invalid start date").
import { decodeEntities } from "../html.ts";
import type { RawItem } from "../types.ts";
import { baseUrl, cfg, type Adapter } from "./types.ts";

const tag = (block: string, name: string) => {
  const m = block.match(new RegExp(`<${name}[^>]*>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${name}>`, "i"));
  return m ? decodeEntities(m[1].trim()) : null;
};

export function parseRss(xml: string, pageUrl: string): RawItem[] {
  return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((m) => {
    const b = m[0];
    return {
      title: tag(b, "title") ?? "",
      start: tag(b, "ev:startdate") ?? tag(b, "startDate"),
      end: tag(b, "ev:enddate") ?? tag(b, "endDate"),
      place: tag(b, "ev:location") ?? tag(b, "location"),
      url: tag(b, "link"),
      description: tag(b, "description"),
      sourceUrl: pageUrl,
    };
  });
}

export const rssAdapter: Adapter = async (ctx) => {
  const url = cfg<string>(ctx, "feedUrl", `${baseUrl(ctx)}/feed`);
  const r = await ctx.get(url, "application/rss+xml,application/xml,text/xml,*/*");
  if (!r) return { items: [], pages: 0 };
  if (r.status !== 200) {
    ctx.notes.push(`${url}: HTTP ${r.status}`);
    return { items: [], pages: 1 };
  }
  return { items: parseRss(r.text, url), pages: 1 };
};
