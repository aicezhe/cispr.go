// Teatro Regio di Parma: the calendar page lists, per day, the shows with category, title and times.
// https://teatroregioparma.it/calendario/?c_year=2026&c_month=12   (checked against a real page, see __fixtures__)
import { decodeEntities } from "../html.ts";
import { pad } from "../time.ts";
import type { RawItem } from "../types.ts";
import { baseUrl, type Adapter } from "./types.ts";

export function parseRegioCalendar(html: string, pageUrl: string): RawItem[] {
  const items: RawItem[] = [];
  for (const cell of html.split('<div class="calendar-cell').slice(1)) {
    const day = cell.match(/data-time="(\d{4})-(\d{1,2})-(\d{1,2})"/);
    if (!day) continue;
    const date = `${day[1]}-${pad(+day[2])}-${pad(+day[3])}`;
    for (const li of cell.split('<li class="show"').slice(1)) {
      const href = li.match(/<a href="([^"]+)"/)?.[1] ?? null;
      const category = li.match(/<div class="category">([^<]*)</)?.[1] ?? null;
      const title = li.match(/<div class="title">([^<]*)</)?.[1];
      if (!title) continue;
      const times = [...li.matchAll(/<span class="time">\s*(\d{1,2}:\d{2})\s*</g)].map((m) => m[1]);
      const starts = times.length ? times.map((t) => `${date}T${pad(+t.split(":")[0])}:${t.split(":")[1]}`) : [date];
      for (const start of starts) {
        items.push({ title: decodeEntities(title), start, place: null, url: href, category: category ? decodeEntities(category) : null, sourceUrl: pageUrl });
      }
    }
  }
  return items;
}

export const regioAdapter: Adapter = async (ctx) => {
  const base = baseUrl(ctx);
  const items: RawItem[] = [];
  let pages = 0;
  // one request per month in the window
  const a = new Date(ctx.window.from), b = ctx.window.to;
  for (let y = a.getUTCFullYear(), m = a.getUTCMonth() + 1; y < b.getUTCFullYear() || (y === b.getUTCFullYear() && m <= b.getUTCMonth() + 1); m === 12 ? (y++, (m = 1)) : m++) {
    if (pages >= 12) break;
    const url = `${base}/calendario/?c_year=${y}&c_month=${m}`;
    const r = await ctx.get(url);
    if (!r) continue;
    pages++;
    if (r.status !== 200) {
      ctx.notes.push(`${url}: HTTP ${r.status}`);
      continue;
    }
    items.push(...parseRegioCalendar(r.text, url));
  }
  return { items, pages };
};
