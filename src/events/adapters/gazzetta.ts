// Gazzetta di Parma: one article per day, "Gli appuntamenti di oggi ...", a plain-text agenda. Needs the LLM.
// Today's article is linked from the home page (checked against a real page, see __fixtures__).
import { decodeEntities, htmlToText } from "../html.ts";
import { pad, romeParts } from "../time.ts";
import type { RawItem } from "../types.ts";
import { baseUrl, cfg, type Adapter } from "./types.ts";
import { verifyLlmItems } from "./llm.ts";

export function dailyArticleLinks(html: string, base: string): { url: string; date: string }[] {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/href="([^"]*\/tutti-gli-eventi\/(\d{4})\/(\d{2})\/(\d{2})\/news\/[^"]*appuntamenti-di-oggi[^"]*)"/g)) {
    out.set(new URL(decodeEntities(m[1]), base).toString(), `${m[2]}-${m[3]}-${m[4]}`);
  }
  return [...out].map(([url, date]) => ({ url, date }));
}

export const gazzettaAdapter: Adapter = async (ctx) => {
  const base = baseUrl(ctx);
  if (!ctx.llm) {
    ctx.notes.push("no ANTHROPIC_API_KEY: html_llm source not read");
    return { items: [], pages: 0 };
  }
  const links = new Map<string, string>();
  let pages = 0;
  for (const p of cfg<string[]>(ctx, "discoveryPaths", ["/", "/sezioni/276/tutti-gli-eventi"])) {
    const r = await ctx.get(base + p);
    if (!r || r.status !== 200) continue;
    pages++;
    for (const l of dailyArticleLinks(r.text, base)) links.set(l.url, l.date);
  }
  const from = romeParts(ctx.window.from), to = romeParts(ctx.window.to);
  const lo = `${from.y}-${pad(from.m)}-${pad(from.d)}`, hi = `${to.y}-${pad(to.m)}-${pad(to.d)}`;
  const items: RawItem[] = [];
  for (const [url, date] of [...links].filter(([, d]) => d >= lo && d <= hi).slice(0, cfg(ctx, "maxArticles", 8))) {
    const r = await ctx.get(url);
    if (!r || r.status !== 200) continue;
    pages++;
    if (await ctx.isUnchanged(url, r.hash)) continue;
    const text = htmlToText(r.text);
    const raw = await ctx.llm.extract({ text, pageUrl: url, today: lo, windowFrom: lo, windowTo: hi, assumedDates: [date], city: "Parma" });
    const { kept, rejected } = verifyLlmItems(raw, text, [date]);
    for (const x of rejected) ctx.notes.push(`rejected "${x.title}": ${x.reason}`);
    items.push(...kept);
  }
  return { items, pages };
};
