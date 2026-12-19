/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { answerDay } from "./answer.ts";
import { parseIcs } from "./adapters/ical.ts";
import { exhibitionNotifier, runIngest, type ExhibitionNote } from "./ingest.ts";
import { createFetcher } from "./fetcher.ts";
import { parseArrowList, parseDetail, parseLabelRange, parseRange, parseTitleRange, ticketText, validateExhibition } from "./exhibitions.ts";
import { matchExhibition } from "./merge.ts";
import { parsePrice } from "./price.ts";
import { MANUAL_EXHIBITIONS } from "./sources.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { seedVenues, validateVenueFile, type VenueFile } from "./venues.ts";

const fx = (n: string) => readFileSync(new URL(`./__fixtures__/${n}`, import.meta.url), "utf8");
const data: VenueFile = JSON.parse(readFileSync(new URL("../../data/venues_parma.json", import.meta.url), "utf8"));
const NOW = romeLocal(2026, 12, 19, 6, 0);

// ---------- seed data
test("venues_parma.json is valid: URLs only with a verification date, parents exist, types allowed", () => {
  assert.deepEqual(validateVenueFile(data), []);
  const names = data.venues.map((v) => v.name);
  for (const n of ["Complesso della Pilotta", "Palazzo del Governatore", "Palazzo Tarasconi", "Pinacoteca Stuard", "Castello dei Burattini", "Camera di San Paolo", "Galleria San Ludovico", "Palazzo Pigorini", "Museo Glauco Lombardi", "Museo d'Arte Cinese ed Etnografico", "APE Parma Museo", "Palazzo Cusani / Casa della Musica", "Casa Museo Toscanini", "Museo Diocesano", "Antica Spezieria di San Giovanni", "Battistero", "CSAC", "Casa del Suono", "Fondazione Magnani-Rocca"]) assert.ok(names.includes(n), n);
  assert.ok(names.some((n) => /Sistema Museale/.test(n))); // university museums
});
test("Pilotta has its five museums as children; Magnani-Rocca is flagged outside the city", () => {
  const kids = data.venues.filter((v) => v.parent === "Complesso della Pilotta").map((v) => v.name);
  assert.deepEqual(kids.sort(), ["Biblioteca Palatina / Galleria Petitot", "Galleria Nazionale", "Museo Archeologico Nazionale", "Museo Bodoniano", "Teatro Farnese"]);
  assert.equal(data.venues.find((v) => v.name === "Fondazione Magnani-Rocca")!.outside_city, true);
  assert.equal(data.venues.find((v) => v.name === "Casa del Suono")!.parent, "Palazzo Cusani / Casa della Musica");
});
test("unverified venues keep null URLs and a note; nothing was guessed", () => {
  for (const n of ["Palazzo del Governatore", "Pinacoteca Stuard", "Camera di San Paolo", "Galleria San Ludovico", "Palazzo Pigorini", "Museo Diocesano", "Antica Spezieria di San Giovanni", "Battistero", "Casa del Suono"]) {
    const v = data.venues.find((x) => x.name === n)!;
    assert.equal(v.website, null, n);
    assert.equal(v.exhibitions_url, null, n);
    assert.match(v.notes ?? "", /UNVERIFIED/, n);
  }
});
test("seed validation catches bad data", () => {
  const bad = (mut: (v: VenueFile) => void) => {
    const c: VenueFile = JSON.parse(JSON.stringify(data));
    mut(c);
    return validateVenueFile(c);
  };
  assert.ok(bad((c) => (c.venues[0].verified_at = null)).some((x) => /no verified_at/.test(x)));
  assert.ok(bad((c) => (c.venues[1].parent = "Nowhere")).some((x) => /unknown parent/.test(x)));
  assert.ok(bad((c) => ((c.venues[0] as any).type = "castle")).some((x) => /bad type/.test(x)));
  assert.ok(bad((c) => c.venues.push({ ...c.venues[0] })).some((x) => /duplicate/.test(x)));
  assert.ok(bad((c) => (c.venues[0].exhibitions_url = "https://evil.example/x")).some((x) => /another host/.test(x)));
  assert.ok(bad((c) => (c.venues[6].notes = null)).some((x) => /no URL and no note/.test(x)));
});
test("seed exhibitions carry the corrected dates", () => {
  const by = Object.fromEntries(MANUAL_EXHIBITIONS.map((x) => [x.title, x]));
  assert.deepEqual([by["Caravaggio e la Luce del Seicento"].start, by["Caravaggio e la Luce del Seicento"].end], ["2026-11-11", "2027-03-28"]);
  assert.deepEqual([by["LEI"].start, by["LEI"].end], ["2026-10-02", "2027-03-08"]);
  assert.deepEqual([by["Gandini del Grano"].start, by["Gandini del Grano"].end], ["2026-10-17", "2027-01-17"]);
  assert.deepEqual([by["UNICHE"].start, by["UNICHE"].end], ["2026-11-09", "2027-01-31"]);
  assert.deepEqual([by["AMOR LOCI"].start, by["AMOR LOCI"].end], ["2026-10-22", "2027-01-31"]);
  assert.equal(by["Asmat: Scultura custode dell'anima"].end, "2027-06-06");
  const g = MANUAL_EXHIBITIONS.find((x) => x.title.startsWith("Remo Gaibazzi"))!;
  assert.equal(g.venue, null);
  assert.equal(g.place, "");
  assert.equal(g.end, "2026-12-31");
  assert.equal(MANUAL_EXHIBITIONS.filter((x) => !x.verified).map((x) => x.title).sort().join("|"), "LEI|Remo Gaibazzi e Dadamaino - Segni di libertà|UNICHE");
});

// ---------- parsers against saved real pages
test("date ranges in the formats the venues use", () => {
  assert.deepEqual(parseRange("11 Novembre 2026 – 28 marzo 2027"), { start: "2026-11-11", end: "2027-03-28" });
  assert.deepEqual(parseRange("Dal 22 ottobre 2026 al 31 gennaio 2027"), { start: "2026-10-22", end: "2027-01-31" });
  assert.deepEqual(parseRange("22 maggio 2026 - 6 giugno 2027"), { start: "2026-05-22", end: "2027-06-06" });
  assert.deepEqual(parseRange("17/10/2026 ➔ 17/01/2027"), { start: "2026-10-17", end: "2027-01-17" });
  assert.equal(parseRange("fino al 13 dicembre 2026"), null); // no start date: never guessed
  assert.equal(parseRange("31 febbraio 2026 - 1 marzo 2026")?.start, "2026-02-31"); // shape only: validateExhibition rejects it via Date check below
});
test("Pilotta list (real page): Gandini del Grano found with dates and link; loans to other cities skipped", () => {
  const items = parseArrowList(fx("pilotta-mostre.html"), "https://complessopilotta.it/category/mostre/", "Complesso della Pilotta");
  const g = items.find((i) => /Gandini/.test(i.title))!;
  assert.deepEqual([g.start, g.end, g.allDay, g.place], ["2026-10-17", "2027-01-17", true, "Complesso della Pilotta"]);
  assert.match(g.url!, /^https:\/\/complessopilotta\.it\/2026\/10\/17\/giorgio-gandini/);
  assert.ok(!items.some((i) => /VANITAS/.test(i.title)), "VANITAS is a loan to Ferrara");
});
test("Palazzo Tarasconi (real page): title and dates come from the heading link", () => {
  const [c, ...rest] = parseTitleRange(fx("tarasconi-mostre.html"), "https://palazzotarasconi.it/mostre/", "Palazzo Tarasconi");
  assert.equal(rest.length, 0);
  assert.equal(c.title, "Caravaggio e la luce del seicento");
  assert.deepEqual([c.start, c.end], ["2026-11-11", "2027-03-28"]);
  assert.equal(c.url, "https://palazzotarasconi.it/mostra/caravaggio-e-la-luce-del-seicento-11-novembre-2026-28-marzo-2027/");
});
test("APE Parma Museo (real page): detail page gives dates, tickets parsed with the existing price rules", () => {
  const it = parseDetail(fx("ape-amor-loci.html"), "https://www.apeparmamuseo.it/mostre/amor-loci/", "APE Parma Museo")!;
  assert.equal(it.title, "AMOR LOCI");
  assert.deepEqual([it.start, it.end], ["2026-10-22", "2027-01-31"]);
  assert.match(it.priceText!, /intero € 8/);
  assert.deepEqual(parsePrice(it.priceText), { type: "paid", from: 8, to: 8, reduced: 5 });
  assert.equal(ticketText("no prices here"), null);
});
test("Museo d'Arte Cinese (real page): 'Mostra: ...' line with the title above it", () => {
  const [a] = parseLabelRange(fx("museocinese-esposizioni.html"), "https://museocineseparma.org/it/museo/esposizioni", "Museo d'Arte Cinese ed Etnografico");
  assert.equal(a.title, "Asmat: Scultura custode dell'anima");
  assert.deepEqual([a.start, a.end], ["2026-05-22", "2027-06-06"]);
});
test("University museums iCal feed (real excerpt) parses", () => {
  const { items } = parseIcs(fx("unipr-eventi.ics"), "https://www.sma.unipr.it/it/eventi/?ical=1");
  assert.equal(items.length, 3);
  for (const i of items) assert.ok(i.title && i.start);
});

// ---------- validation
test("validateExhibition rejects bad dates, wrong domain, titles that are not on the page", () => {
  const ok = { title: "Caravaggio", start: "2026-11-11", end: "2027-03-28", allDay: true, url: "https://palazzotarasconi.it/x", sourceUrl: "x" };
  const c = (pageText: string | null = null) => ({ domain: "palazzotarasconi.it", pageText, now: NOW });
  assert.equal(validateExhibition(ok, c()).ok, true);
  const why = (o: object, pt: string | null = null) => {
    const v = validateExhibition({ ...ok, ...o }, c(pt));
    return v.ok ? "OK" : v.reason;
  };
  assert.match(why({ end: "2026-11-01" }), /end before start/);
  assert.match(why({ start: "1999-01-01", end: "1999-02-01" }), /not plausible/);
  assert.match(why({ start: "2026-13-45" }), /no valid start|plausible/);
  assert.match(why({ start: null }), /no valid start/);
  assert.match(why({ end: "2031-01-01" }), /not plausible/);
  assert.match(why({ end: "2029-12-31", start: "2026-01-01" }), /longer than 800/);
  assert.match(why({ url: "https://other.example/x" }), /not on palazzotarasconi\.it/);
  assert.match(why({ title: "Picasso" }, "Caravaggio 11 novembre 2026 28 marzo 2027"), /title not found/);
  assert.match(why({}, "Caravaggio mostra, dal 12 novembre 2026"), /start 2026-11-11 not found/);
  assert.equal(why({}, "Caravaggio dal 11 novembre 2026 al 28 marzo 2027"), "OK");
  assert.match(why({ title: " " }), /empty title/);
});

// ---------- matching exhibitions across date changes
test("an exhibition is matched by title + place, not by date; unknown place only matches unknown place", () => {
  const ex = (o: any) => ({ city: "parma", title: "Gandini del Grano", startAt: romeLocal(2026, 10, 17), endAt: romeLocal(2027, 1, 17), allDay: true, placeName: "Complesso della Pilotta", address: null, category: "exhibition", priceType: "unknown", priceFrom: null, priceTo: null, url: null, descriptionShort: null, sourceUrl: "", id: "1", fingerprint: "fp", status: "ok", primaryRank: 5, ...o });
  const incoming = ex({ title: "Giorgio Gandini Del Grano – L’enigma di un maestro", endAt: romeLocal(2027, 2, 1), id: undefined });
  assert.equal(matchExhibition(incoming, [ex({})]).kind, "merge");
  assert.equal(matchExhibition(ex({ placeName: "Palazzo Tarasconi" }), [ex({})]).kind, "new");
  assert.equal(matchExhibition(ex({ placeName: "", title: "Gandini del Grano" }), [ex({})]).kind, "new");
  assert.equal(matchExhibition(ex({ placeName: "", title: "Remo Gaibazzi" }), [ex({ placeName: "", title: "Remo Gaibazzi" , fingerprint: "other" })]).kind, "merge");
  assert.equal(matchExhibition(ex({ title: "Carmen" }), [ex({})]).kind, "new");
});

// ---------- database: seed, lifecycle, review flow
const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "bot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, f };
}
const web = (pages: Record<string, string>) => {
  const fetchImpl = (async (input: string) => {
    const u = new URL(String(input));
    if (u.pathname === "/robots.txt") return new Response("", { status: 404 });
    const p = pages[u.href];
    return p !== undefined ? new Response(p, { status: 200 }) : new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
  return createFetcher({ fetchImpl, minIntervalMs: 0, sleep: async () => {}, retries: 0 });
};
const TARA = "https://palazzotarasconi.it/mostre/";
const activate = (name: string) => h.db.query("UPDATE event_sources SET status='active', enabled=true, terms_checked_at=now() WHERE name = $1", [name]);
const ex = async (title: string) => (await h.db.query("SELECT * FROM events WHERE title ILIKE $1", [title])).rows[0];

test("seed: venues, parents, one source per exhibitions page (disabled), corrected exhibition dates, idempotent; old rows are fixed in place", { skip }, async () => {
  // an old row as the first seed left it: wrong start date
  await h.db.query("INSERT INTO event_sources (city, name, kind, fetch_method, trust_rank) VALUES ('parma','Manual (admin)','manual','manual',0)");
  const m = (await h.db.query("SELECT id FROM event_sources WHERE name = 'Manual (admin)'")).rows[0].id;
  await h.db.query(`INSERT INTO events (city,title,start_at,end_at,all_day,place_name,category,fingerprint,primary_source_id) VALUES ('parma','Caravaggio e la Luce del Seicento','2026-12-18T23:00:00Z','2027-03-28T22:59:59Z',true,'Palazzo Tarasconi','exhibition','old-fp',$1)`, [m]);
  const a = await seedVenues(h.db, data);
  const b = await seedVenues(h.db, data);
  assert.equal(a.venues, data.venues.length);
  assert.equal(a.updated, 1);
  assert.equal(a.exhibitions, MANUAL_EXHIBITIONS.length - 1);
  assert.deepEqual([b.exhibitions, b.updated], [0, MANUAL_EXHIBITIONS.length]); // second run: nothing new
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE category='exhibition'")).rows[0].n, MANUAL_EXHIBITIONS.length);
  const car = await ex("Caravaggio e la Luce del Seicento");
  assert.equal(new Date(car.start_at).toISOString(), romeLocal(2026, 11, 11, 0, 0).toISOString());
  assert.equal(car.added_by, "seed");
  assert.ok(car.venue_id);
  assert.equal((await ex("Remo Gaibazzi%")).place_name, "");
  assert.equal((await ex("Remo Gaibazzi%")).venue_id, null);
  // sources: all venue sources start off
  const src = (await h.db.query("SELECT * FROM event_sources WHERE added_by = 'seed' AND kind = 'official_venue'")).rows;
  assert.ok(src.length >= 8);
  assert.ok(src.every((s) => !s.enabled && !s.terms_checked_at && s.trust_rank === 1));
  // parent/child + venue.source_id
  const kids = (await h.db.query("SELECT count(*)::int n FROM venues c JOIN venues p ON p.id = c.parent_venue_id WHERE p.name = 'Complesso della Pilotta'")).rows[0].n;
  assert.equal(kids, 5);
  assert.ok((await h.db.query("SELECT source_id FROM venues WHERE name = 'Palazzo Tarasconi'")).rows[0].source_id);
  assert.equal((await h.db.query("SELECT source_id FROM venues WHERE name = 'Pinacoteca Stuard'")).rows[0].source_id, null);
});

test("lifecycle at the boundaries: starts tomorrow, ends today, ended yesterday", { skip }, async () => {
  await h.db.query("TRUNCATE events CASCADE");
  const s = await addSource(h.db, { name: "L", domain: "l.example" });
  const add = (title: string, a: Date, b: Date) => h.db.query(`INSERT INTO events (city,title,start_at,end_at,all_day,place_name,category,fingerprint,primary_source_id) VALUES ('parma',$1,$2,$3,true,'Pilotta','exhibition',$1,$4)`, [title, a, b, s.id]);
  await add("Starts tomorrow", romeLocal(2026, 12, 20, 0), romeLocal(2027, 1, 20, 23, 59));
  await add("Ends today", romeLocal(2026, 10, 1, 0), romeLocal(2026, 12, 19, 23, 59));
  await add("Ended yesterday", romeLocal(2026, 10, 1, 0), romeLocal(2026, 12, 18, 23, 59));
  const day = (d: string) => ({ kind: "day", date: d, label: "date" }) as const;
  const t19 = (await answerDay(h.db, "parma", day("2026-12-19"), ENV, "2026-12-19")).messages.join("\n");
  assert.match(t19, /Ends today/);
  assert.ok(!t19.includes("Starts tomorrow") && !t19.includes("Ended yesterday"));
  const t20 = (await answerDay(h.db, "parma", day("2026-12-20"), ENV, "2026-12-19")).messages.join("\n");
  assert.match(t20, /Starts tomorrow/);
  assert.ok(!t20.includes("Ends today"));
  assert.match((await answerDay(h.db, "parma", day("2027-01-20"), ENV, "2026-12-19")).messages.join("\n"), /Starts tomorrow/); // last day
  assert.match((await answerDay(h.db, "parma", day("2027-01-21"), ENV, "2026-12-19")).messages[0], /событий в базе нет/);
});

test("venue page flow: matches the seeded exhibition, notifies on changed dates, hides new ones until the admin decides", { skip }, async () => {
  await h.db.query("TRUNCATE events CASCADE; TRUNCATE venues CASCADE; TRUNCATE event_sources CASCADE; DELETE FROM app_state");
  await seedVenues(h.db, data);
  await activate("Palazzo Tarasconi");
  const page = fx("tarasconi-mostre.html");
  const seeded = await ex("Caravaggio e la Luce del Seicento");
  const run = async (html: string, notes: ExhibitionNote[] = []) => {
    const rep = await runIngest(h.db, { city: "parma", from: "2026-12-19", to: "2027-01-31", now: NOW, fetcher: web({ [TARA]: html }), onlySource: "Palazzo Tarasconi", notify: async (n) => void notes.push(...n) });
    return { rep: rep.sources[0], notes };
  };

  // 1. same dates as the seed: merged, no notification, venue page becomes the primary source
  let r = await run(page);
  assert.equal(r.rep.status, "ok");
  assert.equal(r.rep.inserted, 0);
  assert.deepEqual(r.notes, []);
  const merged = await ex("Caravaggio e la Luce del Seicento");
  assert.equal(merged.id, seeded.id);
  assert.equal((await h.db.query("SELECT name FROM event_sources WHERE id = $1", [merged.primary_source_id])).rows[0].name, "Palazzo Tarasconi");
  assert.equal(merged.status, "ok");

  // 2. the venue moves the end date: patched + admin notification
  r = await run(page.replace("28 marzo 2027", "18 aprile 2027"));
  assert.equal(r.notes.length, 1);
  assert.equal(r.notes[0].kind, "dates");
  assert.equal(r.notes[0].oldEnd?.toISOString(), romeLocal(2027, 3, 28, 23, 59).toISOString().replace(/:00\.000Z$/, ":59.999Z").replace(/:\d\d:\d\d\.\d{3}Z$/, ":59:59.999Z"));
  assert.equal(new Date((await ex("Caravaggio e la Luce del Seicento")).end_at).toISOString().slice(0, 10), "2027-04-18");
  r = await run(page.replace("28 marzo 2027", "18 aprile 2027")); // same again: quiet
  assert.deepEqual(r.notes, []);

  // 3. an unknown exhibition: created hidden (needs_review) and announced
  const extra = page + `<h1><a href="https://palazzotarasconi.it/mostra/nuova-mostra-1-febbraio-2027-30-maggio-2027/">Nuova Mostra &#8211; 1 Febbraio 2027 &#8211; 30 maggio 2027</a></h1>`;
  r = await run(extra.replace("18 aprile 2027", "28 marzo 2027"));
  const fresh = r.notes.filter((n) => n.kind === "new");
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].title, "Nuova Mostra");
  const nm = await ex("Nuova Mostra");
  assert.equal(nm.status, "needs_review");
  assert.equal(nm.category, "exhibition");
  assert.equal(nm.all_day, true);
  assert.equal(nm.description_short, null); // nothing invented
  assert.ok(nm.venue_id);
  const hidden = (await answerDay(h.db, "parma", { kind: "day", date: "2027-02-10", label: "date" }, ENV, "2026-12-19")).messages.join("\n");
  assert.ok(!hidden.includes("Nuova Mostra"), "not published before the admin says so");

  // 4. the DM and the buttons
  const tg = fakeTg();
  await exhibitionNotifier(ENV, tg.f)(fresh);
  const dm = tg.calls[0].body;
  assert.equal(dm.chat_id, "777");
  assert.match(dm.text, /Новая выставка\?\nNuova Mostra\n🗓 01\.02\.2027 – 30\.05\.2027\n📍 Palazzo Tarasconi\nhttps:\/\/palazzotarasconi\.it\/mostra\/nuova-mostra/);
  assert.deepEqual(dm.reply_markup.inline_keyboard[0].map((b: any) => b.text), ["Показать", "Скрыть"]);
  const [show, hide] = dm.reply_markup.inline_keyboard[0].map((b: any) => b.callback_data as string);
  assert.ok(show.length < 64 && hide.length < 64);

  // 5. «Показать» publishes; a stranger cannot press it
  const cb = (data: string, from: number) => ({ callback_query: { id: "q", from: { id: from }, data, message: { chat: { id: from }, message_id: 3 } } });
  await handleUpdate(cb(show, 5), { db: h.db, env: ENV, f: tg.f });
  assert.equal((await ex("Nuova Mostra")).status, "needs_review");
  await handleUpdate(cb(show, 777), { db: h.db, env: ENV, f: tg.f });
  assert.equal((await ex("Nuova Mostra")).status, "ok");
  assert.match((await answerDay(h.db, "parma", { kind: "day", date: "2027-02-10", label: "date" }, ENV, "2026-12-19")).messages.join("\n"), /Nuova Mostra/);

  // 6. «Скрыть» hides for good: the next run does not bring it back or notify again
  await handleUpdate(cb(hide, 777), { db: h.db, env: ENV, f: tg.f });
  assert.equal((await ex("Nuova Mostra")).status, "rejected");
  r = await run(extra.replace("18 aprile 2027", "28 marzo 2027"));
  assert.deepEqual(r.notes.filter((n) => n.title === "Nuova Mostra"), []);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE title = 'Nuova Mostra'")).rows[0].n, 1);
  assert.equal((await ex("Nuova Mostra")).status, "rejected");
});

test("dry run on a venue source writes nothing and sends nothing", { skip }, async () => {
  await h.db.query("TRUNCATE events CASCADE; TRUNCATE venues CASCADE; TRUNCATE event_sources CASCADE");
  await seedVenues(h.db, data);
  await activate("Palazzo Tarasconi");
  const sent: ExhibitionNote[] = [];
  const rep = await runIngest(h.db, { city: "parma", from: "2026-12-19", to: "2027-01-31", now: NOW, dry: true, fetcher: web({ [TARA]: fx("tarasconi-mostre.html").replace("Caravaggio e la luce del seicento", "Altra mostra") }), onlySource: "Palazzo Tarasconi", notify: async (n) => void sent.push(...n) });
  assert.equal(rep.sources[0].status, "dry");
  assert.ok(rep.sources[0].inserted >= 1);
  assert.deepEqual(sent, []);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE title = 'Altra mostra'")).rows[0].n, 0);
});

test("the Claude path: output is validated against the page; loans and invented dates are dropped; no key = skipped", { skip }, async () => {
  await h.db.query("TRUNCATE events CASCADE; TRUNCATE venues CASCADE; TRUNCATE event_sources CASCADE");
  await seedVenues(h.db, data);
  await activate("Museo Glauco Lombardi");
  const real = "<html><body><h1>Eventi in corso</h1><p>Riscoprire Guerino Casella, il pittore miniatore. Mostra aperta a ingresso libero fino a domenica 28 febbraio 2027. Dal 10 dicembre 2026 al 20 febbraio 2027 un'altra mostra: Carte antiche.</p></body></html>";
  const llm = {
    extract: async () => [],
    extractExhibitions: async () => [
      { title: "Carte antiche", start: "2026-12-10", end: "2027-02-20", allDay: true, category: "mostra", place: null, priceText: null, description: null, url: "https://www.museoglaucolombardi.it/carte", sourceUrl: "x", hostedHere: true },
      { title: "Riscoprire Guerino Casella", start: "2026-11-01", end: "2027-02-28", allDay: true, category: "mostra", sourceUrl: "x", hostedHere: true }, // the page has no start date: invented
      { title: "Mostra inventata", start: "2026-12-10", end: "2027-02-20", allDay: true, category: "mostra", sourceUrl: "x", hostedHere: true }, // not on the page
      { title: "Prestito a Ferrara", start: "2026-12-10", end: "2027-02-20", allDay: true, category: "mostra", sourceUrl: "x", hostedHere: false },
      { title: "Carte antiche", start: "2026-12-10", end: "2027-02-20", allDay: true, category: "mostra", url: "https://evil.example/x", sourceUrl: "x", hostedHere: true },
    ],
  };
  const url = "https://www.museoglaucolombardi.it/eventi-in-corso/";
  const notes: ExhibitionNote[] = [];
  const rep = await runIngest(h.db, { city: "parma", from: "2026-12-19", to: "2027-01-31", now: NOW, fetcher: web({ [url]: real }), llm, onlySource: "Museo Glauco Lombardi", notify: async (n) => void notes.push(...n) });
  const s = rep.sources[0];
  assert.equal(s.status, "ok");
  assert.deepEqual(notes.map((n) => n.title), ["Carte antiche"]);
  assert.ok(s.notes.some((x) => /Riscoprire.*start 2026-11-01 not found/.test(x)));
  assert.ok(s.notes.some((x) => /Mostra inventata.*title not found/.test(x)));
  assert.ok(s.notes.some((x) => /Prestito a Ferrara.*not hosted/.test(x)));
  assert.ok(s.notes.some((x) => /not on museoglaucolombardi\.it/.test(x)));
  const none = await runIngest(h.db, { city: "parma", from: "2026-12-19", to: "2027-01-31", now: NOW, fetcher: web({ [url]: real }), llm: null, dry: true, onlySource: "Museo Glauco Lombardi" });
  assert.ok(none.sources[0].notes.some((x) => /needs the Claude API/.test(x)));
});

test("sources: a venue source is never fetched until terms are confirmed; weekly cadence filter", { skip }, async () => {
  await h.db.query("TRUNCATE events CASCADE; TRUNCATE venues CASCADE; TRUNCATE event_sources CASCADE");
  await seedVenues(h.db, data);
  let calls = 0;
  const f = createFetcher({ fetchImpl: (async () => { calls++; return new Response("", { status: 404 }); }) as unknown as typeof fetch, minIntervalMs: 0, retries: 0 });
  const rep = await runIngest(h.db, { city: "parma", from: "2026-12-19", to: "2027-01-31", now: NOW, fetcher: f, dry: true });
  assert.equal(calls, 0);
  assert.ok(rep.sources.every((s) => s.status === "skipped"));
  const daily = await runIngest(h.db, { city: "parma", now: NOW, fetcher: f, dry: true, cadence: "daily" });
  const weekly = await runIngest(h.db, { city: "parma", now: NOW, fetcher: f, dry: true, cadence: "weekly" });
  const names = (r: typeof daily) => r.sources.map((s) => s.source);
  assert.ok(names(daily).includes("Complesso della Pilotta") && names(daily).includes("APE Parma Museo"));
  assert.ok(!names(weekly).includes("APE Parma Museo") && names(weekly).includes("Palazzo Tarasconi"));
});
