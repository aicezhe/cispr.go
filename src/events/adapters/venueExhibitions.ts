// One adapter for all venue exhibition pages. fetch_config: { mode, url, defaultPlace, linkPattern?, maxDetail?, onlyExhibitions? }
import { detailLinks, parseArrowList, parseDetail, parseLabelRange, parseTitleRange, validateExhibition } from "../exhibitions.ts";
import { sha256 } from "../fetcher.ts";
import { htmlToText } from "../html.ts";
import { romeDate } from "../time.ts";
import type { RawItem } from "../types.ts";
import { parseIcs } from "./ical.ts";
import { cfg, type Adapter, type AdapterCtx } from "./types.ts";

type Page = { url: string; text: string; html: string };

export const venueExhibitionsAdapter: Adapter = async (ctx) => {
  const url = cfg<string>(ctx, "url", ctx.source.base_url ?? "");
  const mode = cfg<string>(ctx, "mode", "llm");
  const place = cfg<string | null>(ctx, "defaultPlace", null);
  const domain = ctx.source.domain ?? "";
  const items: RawItem[] = [];
  let pages = 0;

  const fetchPage = async (u: string, accept?: string): Promise<Page | null> => {
    const r = await ctx.get(u, accept);
    if (!r) return null;
    pages++;
    if (r.status !== 200) {
      ctx.notes.push(`${u}: HTTP ${r.status}`);
      return null;
    }
    return { url: u, html: r.text, text: r.text };
  };

  const main = await fetchPage(url, mode === "ical" ? "text/calendar,*/*" : undefined);
  if (!main) return { items: [], pages };

  if (mode === "ical") {
    const kept = parseIcs(main.html, url).items.filter((i) => !ctx.source.fetch_config.onlyExhibitions || /mostr|esposizion|exhibit/i.test(`${i.title} ${i.description ?? ""}`));
    for (const i of kept) items.push({ ...i, allDay: true, category: "mostra", place: i.place || place });
  } else if (mode === "arrow-list") items.push(...parseArrowList(main.html, url, place));
  else if (mode === "title-range") items.push(...parseTitleRange(main.html, url, place));
  else if (mode === "label-range") items.push(...parseLabelRange(main.html, url, place));
  else if (mode === "detail-range") {
    for (const link of detailLinks(main.html, url, cfg(ctx, "linkPattern", "/mostre/"), cfg(ctx, "maxDetail", 6))) {
      const p = await fetchPage(link);
      const it = p && parseDetail(p.html, link, place);
      if (it) items.push(it);
    }
  } else if (mode === "llm") {
    if (!ctx.llm?.extractExhibitions) {
      ctx.notes.push("this source needs the Claude API (ANTHROPIC_API_KEY): skipped");
      return { items: [], pages };
    }
    if (await ctx.isUnchanged(url, sha256(main.html))) {
      ctx.notes.push("page unchanged since the last run");
      return { items: [], pages };
    }
    const text = htmlToText(main.html);
    const got = await ctx.llm.extractExhibitions({ text, pageUrl: url, venue: place ?? ctx.source.name, today: romeDate(ctx.now) });
    for (const g of got) {
      if (!g.hostedHere) ctx.notes.push(`${g.title}: not hosted at this venue, skipped`);
      else items.push(g);
    }
  }

  // Validation in code. LLM output is also checked against the page text.
  const text = mode === "llm" ? htmlToText(main.html) : null;
  const good: RawItem[] = [];
  for (const it of items) {
    const v = validateExhibition(it, { domain, pageText: text, now: ctx.now });
    if (v.ok) good.push(it);
    else ctx.notes.push(`rejected "${it.title.slice(0, 50)}": ${v.reason}`);
  }
  return { items: good, pages };
};
export type { AdapterCtx };
