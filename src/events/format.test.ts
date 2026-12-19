import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDigest, dayBlock, digestButton, eventLine, exhibitionBlock, header, isSameDay, priceLabel, splitLines, TG_LIMIT, type DigestEvent } from "./format.ts";
import { dayMonth, romeLocal } from "./time.ts";

const SAT = romeLocal(2026, 12, 19, 7, 30); // Saturday
const FRI = romeLocal(2026, 12, 18, 7, 30);
let n = 0;
const e = (o: Partial<DigestEvent> = {}): DigestEvent => ({
  id: `id${++n}`, title: "Carmen", startAt: romeLocal(2026, 12, 19, 20, 30), endAt: null, allDay: false, placeName: "Teatro Regio", category: "theater",
  priceType: "unknown", priceFrom: null, priceTo: null, url: "https://www.teatroregioparma.it/carmen", ...o,
});

test("header: city declension, genitive month and year", () => {
  assert.equal(header("parma", SAT), "🗓 <b>Сегодня в Парме · 19 декабря 2026</b>");
  assert.match(header("milano", SAT), /в Милане/);
  assert.match(header("bologna", SAT), /в Болонье/);
});
test("month names genitive for all 12 months", () => {
  const want = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  want.forEach((m, i) => assert.equal(dayMonth(romeLocal(2027, i + 1, 5, 12)), `5 ${m}`));
});
test("price labels: free / known / from / unknown", () => {
  assert.equal(priceLabel({ priceType: "free", priceFrom: null, priceTo: null }), "бесплатно");
  assert.equal(priceLabel({ priceType: "paid", priceFrom: 12, priceTo: 12 }), "€12");
  assert.equal(priceLabel({ priceType: "paid", priceFrom: 10, priceTo: null }), "от €10");
  assert.equal(priceLabel({ priceType: "paid", priceFrom: 8, priceTo: 12.5 }), "€8–12,50"); // a plain range is not collapsed into "от"
  assert.equal(priceLabel({ priceType: "paid", priceFrom: 8, priceTo: 8, priceReduced: 5 }), "€8, ред. €5");
  assert.equal(priceLabel({ priceType: "paid", priceFrom: 12.5, priceTo: 12.5 }), "€12,50");
  assert.equal(priceLabel({ priceType: "unknown", priceFrom: null, priceTo: null }), "🎟 по ссылке");
  assert.equal(priceLabel({ priceType: "paid", priceFrom: null, priceTo: null }), "🎟 по ссылке");
});
test("line format and emoji per category", () => {
  assert.equal(eventLine(e({ priceType: "free" })), '🎭 20:30 · <a href="https://www.teatroregioparma.it/carmen">Carmen</a> — Teatro Regio · бесплатно');
  const emoji = { theater: "🎭", music: "🎶", cinema: "🎬", exhibition: "🎨", market: "🎄", sport: "⚽", club: "🪩", family: "👨‍👩‍👧", other: "📍" } as const;
  for (const [c, em] of Object.entries(emoji)) assert.ok(eventLine(e({ category: c as keyof typeof emoji })).startsWith(em + " 20:30"));
});
test("HTML in titles, places and URLs is escaped; Cyrillic and accents survive", () => {
  const l = eventLine(e({ title: "<b>Rock & Roll</b> “è”", placeName: "Caffè <script>", url: 'https://x.example/?a=1&b="2"' }));
  assert.ok(!l.includes("<script>") && !l.includes("<b>Rock"));
  assert.match(l, /&lt;b&gt;Rock &amp; Roll&lt;\/b&gt; “è”/);
  assert.match(l, /Caffè &lt;script&gt;/);
  assert.match(l, /href="https:\/\/x\.example\/\?a=1&amp;b=&quot;2&quot;"/);
  assert.match(eventLine(e({ title: "Концерт «Весна»" })), /Концерт «Весна»/);
});
test("no url = plain title, no javascript: links", () => {
  assert.ok(!eventLine(e({ url: null })).includes("<a "));
  assert.ok(!eventLine(e({ url: "javascript:alert(1)" })).includes("<a "));
});
test("sorted by time, at most 8 lines, the rest under «Ещё»", () => {
  const evs = Array.from({ length: 11 }, (_, i) => e({ title: `Evento ${i}`, startAt: romeLocal(2026, 12, 19, 21 - (i % 10), 0) }));
  const d = buildDigest("parma", SAT, evs);
  assert.equal(d.lines, 8);
  assert.equal(d.more, 3);
  const text = d.messages.join("\n");
  const times = [...text.matchAll(/^. (\d\d:\d\d) ·/gm)].map((m) => m[1]);
  assert.deepEqual(times, [...times].sort());
  assert.match(text, /\nЕщё: .*Evento/);
});
test("multi-day non-exhibitions go to «Ещё» with «до {date}»; exhibitions get their own block", () => {
  const fair = e({ title: "Fiera", category: "market", allDay: true, startAt: romeLocal(2026, 12, 15, 0), endAt: romeLocal(2026, 12, 24, 23, 59), url: null });
  const exhibition = e({ title: "LEI", category: "exhibition", allDay: true, startAt: romeLocal(2026, 12, 1, 0), endAt: romeLocal(2027, 3, 8, 23, 59), url: null });
  const timed = e({ title: "Concerto" });
  const d = buildDigest("parma", SAT, [exhibition, timed, fair]);
  const text = d.messages.join("\n");
  assert.match(text, /Ещё: Fiera \(до 24 декабря\)/);
  assert.equal(d.lines, 1);
  assert.ok(!/\d\d:\d\d · LEI/.test(text));
  assert.ok(!/Ещё:.*LEI/.test(text));
});
test("exhibition block: place, title · до date year · price, description, link", () => {
  const x = e({ title: "AMOR LOCI", category: "exhibition", placeName: "Palazzo Pigorini", allDay: true, startAt: romeLocal(2026, 12, 1, 0), endAt: romeLocal(2027, 1, 31, 23, 59), priceType: "paid", priceFrom: 5, priceTo: 8, url: "https://example.org/amor?a=1&b=2", description: "Выставка о городе & его <жителях>." });
  assert.deepEqual(exhibitionBlock(x), [
    "📍 Palazzo Pigorini",
    "<b>AMOR LOCI</b> · до 31 января 2027 · €5–8",
    "Выставка о городе &amp; его &lt;жителях&gt;.",
    '🔗 <a href="https://example.org/amor?a=1&amp;b=2">Подробнее</a>',
  ]);
});
test("exhibition block: unknown price and missing description/link are left out; description capped at 200", () => {
  const x = e({ title: "LEI", category: "exhibition", allDay: true, startAt: romeLocal(2026, 12, 1, 0), endAt: romeLocal(2027, 3, 8, 23, 59), url: null });
  assert.deepEqual(exhibitionBlock(x), ["📍 Teatro Regio", "<b>LEI</b> · до 8 марта 2027"]);
  const long = exhibitionBlock({ ...x, description: "а".repeat(400) })[2];
  assert.ok(long.length <= 200 && long.endsWith("…"));
  assert.match(exhibitionBlock({ ...x, priceType: "free" })[1], /· бесплатно$/);
});
test("same-day counts exclude exhibitions and multi-day events", () => {
  const ex = e({ category: "exhibition", allDay: true, startAt: romeLocal(2026, 12, 1, 0), endAt: romeLocal(2027, 3, 8, 23, 59) });
  const multi = e({ category: "market", allDay: true, startAt: romeLocal(2026, 12, 15, 0), endAt: romeLocal(2026, 12, 24, 23, 59) });
  assert.ok(isSameDay(e()) && !isSameDay(ex) && !isSameDay(multi));
});
test("an exhibition running several days is printed once in a multi-day answer", () => {
  const x = e({ title: "LEI", category: "exhibition", allDay: true, startAt: romeLocal(2026, 12, 1, 0), endAt: romeLocal(2027, 3, 8, 23, 59) });
  const seen = new Set<string>();
  const sat = dayBlock([x], SAT, seen);
  const sun = dayBlock([x], romeLocal(2026, 12, 20, 9), seen);
  assert.equal(sat.exhibitions.length, 1);
  assert.equal(sun.exhibitions.length, 0);
  assert.equal(sun.count, 1);
});
test("no greetings or hashtags", () => {
  const text = buildDigest("parma", SAT, [e(), e()]).messages.join("\n");
  assert.ok(!/#\w|привет|добрый/i.test(text));
});
test("Friday adds «На выходных» (max 5); other days do not", () => {
  const wk = Array.from({ length: 7 }, (_, i) => e({ title: `W${i}`, startAt: romeLocal(2026, 12, 19 + (i % 2), 10 + i, 0) }));
  const fri = buildDigest("parma", FRI, [e({ startAt: romeLocal(2026, 12, 18, 20, 0) }), e({ startAt: romeLocal(2026, 12, 18, 21, 0) }), ...wk]).messages.join("\n");
  assert.match(fri, /На выходных/);
  assert.equal([...fri.split("На выходных")[1].matchAll(/^\S+ (?:сб|вс)/gm)].length, 5);
  assert.ok(!buildDigest("parma", SAT, [...wk]).messages.join("\n").includes("На выходных"));
});
test("button: deep link to the top event, or to the city list", () => {
  const env = { BOT_USERNAME: "@cisprgobot", APP_SHORT_NAME: "go" };
  assert.deepEqual(digestButton(env, "parma", "abc"), [[{ text: "Найти компанию", url: "https://t.me/cisprgobot/go?startapp=event_abc" }]]);
  assert.equal(digestButton(env, "parma", null)![0][0].url, "https://t.me/cisprgobot/go?startapp=city_parma");
  assert.equal(digestButton({}, "parma", "abc"), undefined);
});
test("4096 split never cuts an event", () => {
  const evs = Array.from({ length: 8 }, (_, i) => e({ title: "Ж".repeat(480), startAt: romeLocal(2026, 12, 19, 10 + i, 0) }));
  const d = buildDigest("parma", SAT, evs);
  assert.ok(d.messages.length >= 2);
  for (const m of d.messages) {
    assert.ok(m.length <= TG_LIMIT);
    assert.equal((m.match(/<a /g) ?? []).length, (m.match(/<\/a>/g) ?? []).length); // no half event / half tag
  }
  assert.deepEqual(splitLines(["a", "b"], 10), ["a\nb"]);
  assert.deepEqual(splitLines(["aaaaaa", "bbbbbb"], 10), ["aaaaaa", "bbbbbb"]);
});
