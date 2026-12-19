// iCalendar (.ics) -> RawItem[]. RRULE (recurring) events are skipped and counted: expanding them is a later step.
import type { RawItem } from "../types.ts";

const unescape = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

function toIso(value: string, params: string): string | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (m[4] === undefined) return date;
  const tz = params.match(/TZID=([^;:]+)/i)?.[1];
  if (tz && tz !== "Europe/Rome" && !m[7]) return null; // other zones are not converted: better skipped than shifted
  return `${date}T${m[4]}:${m[5]}${m[7] ? "Z" : ""}`;
}

export function parseIcs(text: string, pageUrl: string): { items: RawItem[]; recurringSkipped: number } {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/); // unfold continuation lines
  const items: RawItem[] = [];
  let recurringSkipped = 0;
  let ev: Record<string, { v: string; p: string }> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") ev = {};
    else if (line === "END:VEVENT" && ev) {
      if (ev.RRULE) recurringSkipped++;
      else if (ev.SUMMARY && ev.DTSTART) {
        const start = toIso(ev.DTSTART.v, ev.DTSTART.p);
        items.push({
          title: unescape(ev.SUMMARY.v),
          start,
          end: ev.DTEND ? toIso(ev.DTEND.v, ev.DTEND.p) : null,
          place: ev.LOCATION ? unescape(ev.LOCATION.v) : null,
          url: ev.URL?.v.trim() ?? null,
          description: ev.DESCRIPTION ? unescape(ev.DESCRIPTION.v) : null,
          sourceUrl: pageUrl,
        });
      }
      ev = null;
    } else if (ev) {
      const m = line.match(/^([A-Z-]+)((?:;[^:]*)?):(.*)$/);
      if (m) ev[m[1]] = { v: m[3], p: m[2] };
    }
  }
  return { items, recurringSkipped };
}

import { baseUrl, cfg, type Adapter } from "./types.ts";
export const icalAdapter: Adapter = async (ctx) => {
  const url = cfg<string>(ctx, "feedUrl", `${baseUrl(ctx)}/events.ics`);
  const r = await ctx.get(url, "text/calendar,*/*");
  if (!r) return { items: [], pages: 0 };
  if (r.status !== 200) {
    ctx.notes.push(`${url}: HTTP ${r.status}`);
    return { items: [], pages: 1 };
  }
  const { items, recurringSkipped } = parseIcs(r.text, url);
  if (recurringSkipped) ctx.notes.push(`${recurringSkipped} recurring events skipped (RRULE not expanded)`);
  return { items, pages: 1 };
};
