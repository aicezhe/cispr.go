// Exhibition extraction from a venue's own pages. Deterministic parsers first (tested on saved real pages),
// Claude only for prose pages, and EVERYTHING goes through validateExhibition before it is stored.
import { decodeEntities, htmlToText } from "./html.ts";
import { dateEvidenced } from "./adapters/llm.ts";
import { hostOf } from "./normalize.ts";
import { normalize_title } from "./text.ts";
import type { RawItem } from "./types.ts";

const MONTHS: Record<string, number> = {
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12,
};
const z = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${z(m)}-${z(d)}`;
const D = "(\\d{1,2})\\s*(?:°|º)?\\s+([a-zà-ù]+)\\s+(\\d{4})"; // "11 Novembre 2026", "1° gennaio 2027"
const SEP = "\\s*(?:–|—|-|&#8211;)\\s*";

function dmy(d: string, mon: string, y: string): string | null {
  const m = MONTHS[mon.toLowerCase()];
  return m ? iso(+y, m, +d) : null;
}

export type Range = { start: string; end: string };
// "11 Novembre 2026 – 28 marzo 2027", "dal 22 ottobre 2026 al 31 gennaio 2027", "17/10/2026 ➔ 17/01/2027", "22 maggio 2026 - 6 giugno 2027"
export function parseRange(text: string): Range | null {
  const t = text.replace(/\s+/g, " ");
  let m = t.match(/(\d{2})\/(\d{2})\/(\d{4})\s*(?:➔|→|-|–)\s*(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return { start: iso(+m[3], +m[2], +m[1]), end: iso(+m[6], +m[5], +m[4]) };
  m = t.match(new RegExp(`dal\\s+${D}\\s+al\\s+${D}`, "i")) ?? t.match(new RegExp(`${D}${SEP}${D}`, "i"));
  if (m) {
    const s = dmy(m[1], m[2], m[3]), e = dmy(m[4], m[5], m[6]);
    if (s && e) return { start: s, end: e };
  }
  return null;
}
const RANGE_IN_TITLE = new RegExp(`\\s*${SEP}\\s*${D}${SEP}${D}\\s*$`, "i");

const anchorMap = (html: string) => {
  const out: { href: string; text: string; label: string }[] = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].match(/href="([^"]+)"/)?.[1];
    if (!href) continue;
    out.push({ href: decodeEntities(href), text: decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(), label: decodeEntities(m[1].match(/aria-label="([^"]*)"/)?.[1] ?? "") });
  }
  return out;
};
const abs = (href: string, base: string) => {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
};
const base = (title: string, extra: Partial<RawItem>, r: Range, sourceUrl: string): RawItem => ({
  title, start: r.start, end: r.end, allDay: true, category: "mostra", sourceUrl, ...extra,
});

// Pilotta: "08/10/2026 ➔ 31/01/2027 \n TITLE \n first line of the text". Loans to other cities are skipped ("prestito").
export function parseArrowList(html: string, pageUrl: string, place: string | null): RawItem[] {
  const text = htmlToText(html, 200_000);
  const anchors = anchorMap(html).filter((a) => a.label.startsWith("click and read more about:"));
  const items: RawItem[] = [];
  const re = /(\d{2}\/\d{2}\/\d{4})\s*➔\s*(\d{2}\/\d{2}\/\d{4})\s*\n\s*([^\n]+)\n?([^\n]*)/g;
  for (const m of text.matchAll(re)) {
    const r = parseRange(`${m[1]} ➔ ${m[2]}`);
    const title = m[3].trim();
    const snippet = m[4].trim();
    if (!r || /prestito/i.test(`${title} ${snippet}`)) continue;
    const a = anchors.find((x) => normalize_title(x.label.replace("click and read more about:", "")) === normalize_title(title));
    items.push(base(title, { place, url: a ? abs(a.href, pageUrl) : null, description: snippet && !/^\d{2}\//.test(snippet) ? snippet : null }, r, pageUrl));
  }
  return items;
}

// Palazzo Tarasconi: the heading link carries the dates: "Caravaggio e la luce del seicento – 11 Novembre 2026 – 28 marzo 2027".
export function parseTitleRange(html: string, pageUrl: string, place: string | null): RawItem[] {
  const items: RawItem[] = [];
  for (const a of anchorMap(html)) {
    const m = a.text.match(RANGE_IN_TITLE);
    if (!m) continue;
    const r = parseRange(a.text.slice(m.index));
    if (r) items.push(base(a.text.slice(0, m.index).trim(), { place, url: abs(a.href, pageUrl) }, r, pageUrl));
  }
  return items;
}

// Museo d'Arte Cinese: "<title>\nCondividi\nMostra: 22 maggio 2026 - 6 giugno 2027".
export function parseLabelRange(html: string, pageUrl: string, place: string | null): RawItem[] {
  const lines = htmlToText(html, 200_000).split("\n").map((l) => l.trim()).filter(Boolean);
  const items: RawItem[] = [];
  lines.forEach((l, i) => {
    const m = l.match(/^Mostra:\s*(.+)$/i);
    const r = m && parseRange(m[1]);
    if (!r) return;
    let j = i - 1;
    while (j >= 0 && /^(condividi|share)$/i.test(lines[j])) j--;
    if (j >= 0) items.push(base(lines[j].replace(/\s+/g, " "), { place }, r, pageUrl));
  });
  return items;
}

// A single exhibition page: title, "dal ... al ...", ticket lines, meta description.
export function parseDetail(html: string, pageUrl: string, place: string | null): RawItem | null {
  const text = htmlToText(html, 60_000);
  const r = parseRange(text);
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const title = decodeEntities((h1 ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+-\s+[^-]+$/, "").replace(/\s+/g, " ").trim();
  if (!r || !title) return null;
  const desc = html.match(/<meta[^>]+(?:name="description"|property="og:description")[^>]+content="([^"]*)"/i)?.[1];
  return base(title, { place, url: pageUrl, priceText: ticketText(text), description: desc ? decodeEntities(desc) : null }, r, pageUrl);
}

// Ticket lines copied verbatim from the page; never invented.
export function ticketText(text: string): string | null {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => /€|ingresso\s+libero|gratuit/i.test(l) && l.length < 160);
  return lines.length ? lines.slice(0, 2).join("; ") : null;
}

export function detailLinks(html: string, pageUrl: string, pattern: string, max: number): string[] {
  const host = hostOf(pageUrl);
  const out = new Set<string>();
  for (const a of anchorMap(html)) {
    const u = abs(a.href, pageUrl);
    if (u && hostOf(u) === host && new URL(u).pathname.includes(pattern) && new URL(u).pathname.replace(/\/$/, "") !== pattern.replace(/\/$/, "") && !/\/categoria|\/category/.test(u)) out.add(u.split("#")[0]);
  }
  return [...out].slice(0, max);
}

// ---- validation (the brief's list): dates sane, end >= start, url on the venue domain, title found in the page text.
export type ValidateCtx = { domain: string; pageText: string | null; now: Date };
export function validateExhibition(it: RawItem, c: ValidateCtx): { ok: true } | { ok: false; reason: string } {
  if (!it.title || it.title.trim().length < 3) return { ok: false, reason: "empty title" };
  const s = it.start?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const e = it.end?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const real = (m: RegExpMatchArray) => {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  };
  if (!s || !real(s)) return { ok: false, reason: `no valid start date "${it.start}"` };
  const sane = (y: number) => y >= c.now.getUTCFullYear() - 5 && y <= c.now.getUTCFullYear() + 3;
  if (!sane(+s[1])) return { ok: false, reason: `start year ${s[1]} is not plausible` };
  if (it.end) {
    if (!e || !real(e)) return { ok: false, reason: `invalid end date "${it.end}"` };
    if (!sane(+e[1])) return { ok: false, reason: `end year ${e[1]} is not plausible` };
    if (it.end < it.start!) return { ok: false, reason: "end before start" };
    if (new Date(it.end).getTime() - new Date(it.start!).getTime() > 800 * 86_400_000) return { ok: false, reason: "exhibition longer than 800 days" };
  }
  if (it.url) {
    const h = hostOf(it.url);
    if (!h || !(h === c.domain || h.endsWith("." + c.domain))) return { ok: false, reason: `url ${h} is not on ${c.domain}` };
  }
  if (c.pageText !== null) {
    if (!normalize_title(c.pageText).includes(normalize_title(it.title))) return { ok: false, reason: "title not found in the page text" };
    if (!dateEvidenced(c.pageText, it.start!, [])) return { ok: false, reason: `start ${it.start} not found in the page text` };
    if (it.end && !dateEvidenced(c.pageText, it.end, [])) return { ok: false, reason: `end ${it.end} not found in the page text` };
  }
  return { ok: true };
}
