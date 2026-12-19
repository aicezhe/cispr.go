/* eslint-disable @typescript-eslint/no-explicit-any */
// Parsers run against excerpts of REAL pages saved in __fixtures__ (see the comment at the top of each fixture).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dailyArticleLinks } from "./adapters/gazzetta.ts";
import { extractJsonLdEvents } from "./adapters/jsonld.ts";
import { parseIcs } from "./adapters/ical.ts";
import { dateEvidenced, timeAppearsInText, verifyLlmItems, createClaudeLlm } from "./adapters/llm.ts";
import { postLinks, slugDates } from "./adapters/oggiaparma.ts";
import { parseRegioCalendar } from "./adapters/regio.ts";
import { parseRss } from "./adapters/rss.ts";
import { parseWpEventList } from "./adapters/teatrodue.ts";
import { htmlToText } from "./html.ts";
import { romeLocal } from "./time.ts";
import type { RawItem } from "./types.ts";

const fx = (n: string) => readFileSync(new URL(`./__fixtures__/${n}`, import.meta.url), "utf8");

test("Teatro Regio calendar fixture", () => {
  const items = parseRegioCalendar(fx("regio-calendario-2026-12.html"), "https://www.teatroregioparma.it/calendario/?c_year=2026&c_month=12");
  assert.ok(items.length >= 8);
  assert.equal(items[0].title, "Piccolo Orso e la montagna di ghiaccio");
  assert.match(items[0].start!, /^2026-12-04T/);
  for (const i of items) assert.ok(i.title && i.start && i.sourceUrl);
});
test("Teatro Due: WP list + per-page JSON-LD", () => {
  const list = parseWpEventList(fx("teatrodue-wpjson-events.json"));
  assert.ok(list.length >= 2 && list[0].link.startsWith("https://www.teatrodue.org/"));
  const [e] = extractJsonLdEvents(fx("teatrodue-event-people-places-things.html"), "https://www.teatrodue.org/events/x/");
  assert.match(e.title, /People/i);
  assert.equal(e.start, "2026-12-19T20:30+1:00"); // the real, non-standard offset
  assert.match(e.place ?? "", /Spazio Grande/);
});
test("Oggi a Parma: JSON-LD without startDate is ignored (no 09:00 default from datePublished)", () => {
  assert.deepEqual(extractJsonLdEvents(fx("oggiaparma-people-places-things.html"), "https://www.oggiaparma.it/x"), []);
});
test("Oggi a Parma: post links and slug dates", () => {
  assert.ok(postLinks(fx("oggiaparma-category-links.html")).length >= 5);
  const win = { from: romeLocal(2026, 12, 19), to: romeLocal(2027, 1, 31) };
  assert.deepEqual(slugDates("https://www.oggiaparma.it/19-e-20-12-people-places-things/", win), ["2026-12-19", "2026-12-20"]);
  assert.deepEqual(slugDates("https://www.oggiaparma.it/no-date-here/", win), []);
});
test("Gazzetta: daily article link on the home page", () => {
  const l = dailyArticleLinks(fx("gazzetta-home-links.html"), "https://www.gazzettadiparma.it");
  assert.equal(l.length, 1);
  assert.equal(l[0].date, "2026-12-19");
});

// ---- the LLM verification layer on the real Gazzetta text
const text = htmlToText(fx("gazzetta-appuntamenti-2026-12-19.html"));
test("time spellings seen on Gazzetta: 'alle 9,30', 'alle 13', 'alle 17'", () => {
  assert.ok(timeAppearsInText(text, 9, 30));
  assert.ok(timeAppearsInText(text, 13, 0));
  assert.ok(timeAppearsInText(text, 17, 0));
  assert.ok(!timeAppearsInText(text, 9, 0)); // not on the page
  assert.ok(timeAppearsInText("ore 20.30", 20, 30));
});
test("date evidence", () => {
  assert.ok(dateEvidenced("sabato 19 dicembre", "2026-12-19", []));
  assert.ok(dateEvidenced("dal 19/12", "2026-12-19", []));
  assert.ok(dateEvidenced("nothing", "2026-12-19", ["2026-12-19"])); // the page is about this day
  assert.ok(!dateEvidenced("sabato 20 dicembre", "2026-12-19", []));
});
test("verifyLlmItems keeps evidenced items, drops invented dates, downgrades invented times", () => {
  const base = { sourceUrl: "https://www.gazzettadiparma.it/x", place: "Palazzo del Governatore" };
  const items: RawItem[] = [
    { ...base, title: "Patto sociale per Parma", start: "2026-12-19T09:30" },
    { ...base, title: "Invented time", start: "2026-12-19T09:00" },
    { ...base, title: "Wrong day", start: "2026-12-27T10:00" },
    { ...base, title: "Garbage", start: "soon" },
  ];
  const r = verifyLlmItems(items, text, ["2026-12-19"]);
  assert.equal(r.kept.length, 2);
  assert.equal(r.kept[0].timeInText, true);
  assert.equal(r.kept[1].timeInText, false);
  assert.equal(r.rejected.length, 2);
});
test("Claude client: no key = no LLM; forced tool call is parsed (mocked API)", async () => {
  assert.equal(createClaudeLlm({}), null);
  let sent: any;
  const f = (async (_u: string, init: any) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ content: [{ type: "tool_use", input: { events: [{ title: "A", start: "2026-12-19T13:00", place: "P", price_text: null, url: null }] } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const llm = createClaudeLlm({ ANTHROPIC_API_KEY: "k", EXTRACT_MODEL: "m" }, f)!;
  const out = await llm.extract({ text: "t", pageUrl: "https://x/", today: "2026-12-19", windowFrom: "2026-12-19", windowTo: "2027-01-31", assumedDates: [], city: "parma" });
  assert.equal(out[0].title, "A");
  assert.equal(sent.model, "m");
  assert.deepEqual(sent.tool_choice, { type: "tool", name: "report_events" });
});

test("iCal and RSS parsers (synthetic input: no real feed was available)", () => {
  const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Jazz night\r\nDTSTART;TZID=Europe/Rome:20261220T210000\r\nLOCATION:Club X\r\nURL:https://e.example/1\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Weekly\r\nDTSTART:20261221T100000Z\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nEND:VCALENDAR";
  const r = parseIcs(ics, "https://e.example/feed.ics");
  assert.equal(r.items.length, 1);
  assert.equal(r.recurringSkipped, 1);
  const rss = `<rss><channel><item><title>Fiera</title><link>https://e.example/f</link><ev:startdate xmlns:ev="x">2026-12-22T10:00:00</ev:startdate></item></channel></rss>`;
  assert.equal(parseRss(rss, "https://e.example/rss").length, 1);
});
