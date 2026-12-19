// Oggi a Parma: WordPress posts, one per event, with the date at the start of the slug ("19-e-20-12-...", "20-12-...").
// The post's JSON-LD has no event date (only the publication date), so the time must be read from the text -> LLM.
import { decodeEntities, htmlToText } from "../html.ts";
import { pad, romeParts } from "../time.ts";
import type { RawItem } from "../types.ts";
import { baseUrl, cfg, type Adapter } from "./types.ts";
import { verifyLlmItems } from "./llm.ts";

// "19-e-20-12-people-places..." -> days [19, 20], month 12.  "5-12-inaugura..." -> [5], 12.
export function slugDates(url: string, win: { from: Date; to: Date }): string[] {
  const m = new URL(url).pathname.match(/^\/(\d{1,2})(?:-e-(\d{1,2}))?-(\d{1,2})-/);
  if (!m) return [];
  const month = +m[3];
  const days = [+m[1], ...(m[2] ? [+m[2]] : [])];
  const years = [romeParts(win.from).y, romeParts(win.to).y];
  const out: string[] = [];
  for (const d of days) {
    for (const y of new Set(years)) {
      const iso = `${y}-${pad(month)}-${pad(d)}`;
      const t = new Date(`${iso}T12:00:00Z`).getTime();
      if (!Number.isNaN(t) && t >= win.from.getTime() - 86_400_000 && t <= win.to.getTime() + 86_400_000) out.push(iso);
    }
  }
  return out;
}

export function postLinks(html: string): string[] {
  return [...new Set([...html.matchAll(/href="(https:\/\/www\.oggiaparma\.it\/\d[^"]*)"/g)].map((m) => decodeEntities(m[1])))];
}

export const oggiAParmaAdapter: Adapter = async (ctx) => {
  const base = baseUrl(ctx);
  if (!ctx.llm) {
    ctx.notes.push("no ANTHROPIC_API_KEY: html_llm source not read");
    return { items: [], pages: 0 };
  }
  const todo = new Map<string, string[]>();
  let pages = 0;
  for (const p of cfg<string[]>(ctx, "discoveryPaths", ["/category/eventi-musica-parma/", "/category/eventi-arte-parma/", "/category/eventi-food-parma/"])) {
    const r = await ctx.get(base + p);
    if (!r || r.status !== 200) continue;
    pages++;
    for (const u of postLinks(r.text)) {
      const dates = slugDates(u, ctx.window);
      if (dates.length) todo.set(u, dates);
    }
  }
  const lo = romeParts(ctx.window.from), hi = romeParts(ctx.window.to);
  const items: RawItem[] = [];
  for (const [url, dates] of [...todo].slice(0, cfg(ctx, "maxPosts", 25))) {
    const r = await ctx.get(url);
    if (!r || r.status !== 200) continue;
    pages++;
    if (await ctx.isUnchanged(url, r.hash)) continue;
    const text = htmlToText(r.text, 12_000);
    const raw = await ctx.llm.extract({
      text, pageUrl: url, today: `${lo.y}-${pad(lo.m)}-${pad(lo.d)}`, windowFrom: `${lo.y}-${pad(lo.m)}-${pad(lo.d)}`,
      windowTo: `${hi.y}-${pad(hi.m)}-${pad(hi.d)}`, assumedDates: dates, city: "Parma",
    });
    const { kept, rejected } = verifyLlmItems(raw, text, dates);
    for (const x of rejected) ctx.notes.push(`rejected "${x.title}": ${x.reason}`);
    items.push(...kept);
  }
  return { items, pages };
};
