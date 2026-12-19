import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { createFetcher } from "./fetcher.ts";
import { gateReason, monitoringAlerts, resolveWindow, runIngest } from "./ingest.ts";
import { seedSources } from "./seed.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const fx = (n: string) => readFileSync(new URL(`./__fixtures__/${n}`, import.meta.url), "utf8");
const NOW = romeLocal(2026, 12, 2, 6, 0);
const opts = { from: "2026-12-02", to: "2026-12-31", now: NOW };

// A fake internet: robots.txt = 404 (allowed), the Regio calendar = the real saved page. Everything else throws.
function internet(extra: (url: URL) => Response | null = () => null) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const u = new URL(String(input));
    calls.push(u.href);
    const x = extra(u);
    if (x) return x;
    if (u.pathname === "/robots.txt") return new Response("", { status: 404 });
    if (u.host === "www.teatroregioparma.it" && u.pathname === "/calendario/") return new Response(fx("regio-calendario-2026-12.html"), { status: 200 });
    throw new Error("network down: " + u.href);
  }) as unknown as typeof fetch;
  return { calls, fetcher: createFetcher({ fetchImpl, minIntervalMs: 0, sleep: async () => {}, retries: 1 }) };
}
const regio = { name: "Regio", domain: "teatroregioparma.it", base_url: "https://www.teatroregioparma.it", config: { adapter: "regio-calendar", defaultPlace: "Teatro Regio di Parma" } };

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });
const count = async (t: string) => Number((await h.db.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n);
const reset = () => h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state");

test("gating: nothing is fetched until a human enabled the source and confirmed the terms", { skip }, async () => {
  await reset();
  await addSource(h.db, { ...regio, name: "no-terms", terms: false, domain: "a.example", config: regio.config });
  await addSource(h.db, { ...regio, name: "robots-false", robots_ok: false, domain: "b.example" });
  await addSource(h.db, { ...regio, name: "disabled", enabled: false, domain: "c.example" });
  await addSource(h.db, { ...regio, name: "candidate", status: "candidate", domain: "d.example" });
  await addSource(h.db, { ...regio, name: "rejected", status: "rejected", domain: "e.example" });
  const net = internet();
  const rep = await runIngest(h.db, { ...opts, fetcher: net.fetcher });
  assert.deepEqual(rep.sources.map((s) => s.status), ["skipped", "skipped", "skipped", "skipped", "skipped"]);
  assert.deepEqual(net.calls, []); // not even robots.txt
  assert.equal(await count("events"), 0);
  assert.match(rep.sources.find((s) => s.source === "no-terms")!.skipped!, /terms/);
});

test("ingest writes events; the second run changes nothing (idempotent); links and raw rows are recorded", { skip }, async () => {
  await reset();
  await addSource(h.db, regio);
  const a = await runIngest(h.db, { ...opts, fetcher: internet().fetcher });
  const s1 = a.sources[0];
  assert.equal(s1.status, "ok");
  assert.ok(s1.inserted >= 8, JSON.stringify(s1));
  const n = await count("events");
  const links = await count("event_source_links");
  const raw = await count("raw_events");
  assert.equal(n, s1.inserted);

  const b = await runIngest(h.db, { ...opts, fetcher: internet().fetcher });
  assert.equal(b.sources[0].inserted, 0);
  assert.equal(b.sources[0].updated, 0);
  assert.equal(await count("events"), n);
  assert.equal(await count("event_source_links"), links);
  assert.equal(await count("raw_events"), raw);
  const ev = (await h.db.query("SELECT * FROM events LIMIT 1")).rows[0];
  assert.ok(ev.description_short === null || ev.description_short.length <= 200);
  assert.equal((await h.db.query("SELECT last_run_status FROM event_sources")).rows[0].last_run_status, "ok");
});

test("dry run writes nothing but reports what would happen", { skip }, async () => {
  await reset();
  await addSource(h.db, regio);
  const rep = await runIngest(h.db, { ...opts, dry: true, fetcher: internet().fetcher });
  assert.equal(rep.sources[0].status, "dry");
  assert.ok(rep.sources[0].inserted >= 8);
  assert.equal(await count("events"), 0);
  assert.equal(await count("ingestion_runs"), 0);
  assert.equal(await count("app_state"), 0);
});

test("one failing source does not break the others", { skip }, async () => {
  await reset();
  await addSource(h.db, { name: "A-broken", domain: "broken.example", base_url: "https://broken.example", trust_rank: 1, config: { adapter: "ical", feedUrl: "https://broken.example/x.ics" } });
  await addSource(h.db, regio);
  const rep = await runIngest(h.db, { ...opts, fetcher: internet().fetcher });
  const by = Object.fromEntries(rep.sources.map((s) => [s.source, s]));
  assert.equal(by["A-broken"].status, "failed");
  assert.match(by["A-broken"].error!, /network down|fetch failed/);
  assert.equal(by["Regio"].status, "ok");
  assert.ok(by["Regio"].inserted > 0);
  const row = (await h.db.query("SELECT last_run_status, last_error FROM event_sources WHERE name = 'A-broken'")).rows[0];
  assert.equal(row.last_run_status, "failed");
});

test("robots.txt that forbids the page: no events, reason in notes", { skip }, async () => {
  await reset();
  await addSource(h.db, regio);
  const net = internet((u) => (u.pathname === "/robots.txt" ? new Response("User-agent: *\nDisallow: /calendario/", { status: 200 }) : null));
  const rep = await runIngest(h.db, { ...opts, fetcher: net.fetcher });
  assert.equal(rep.sources[0].inserted, 0);
  assert.ok(rep.sources[0].notes.some((n) => /robots/.test(n)));
  assert.ok(!net.calls.some((c) => c.includes("/calendario/")));
});

test("batches of N events = one transaction each", { skip }, async () => {
  await reset();
  await addSource(h.db, regio);
  h.db.begins = 0;
  const rep = await runIngest(h.db, { ...opts, fetcher: internet().fetcher, batchSize: 3 });
  const parsed = rep.sources[0].parsed - rep.sources[0].rejected;
  // +1 per supersede pass (also a transaction)
  assert.equal(h.db.begins, Math.ceil(parsed / 3) + 1);
});

test("two sources, same event: the better-ranked source wins fields, both are linked, nothing duplicated", { skip }, async () => {
  await reset();
  await addSource(h.db, regio); // rank 1
  const ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Piccolo Orso e la montagna di ghiaccio\nDTSTART;TZID=Europe/Rome:20261204T100000\nLOCATION:Teatro Regio di Parma\nURL:https://press.example/orso\nEND:VEVENT\nEND:VCALENDAR";
  await addSource(h.db, { name: "Press", domain: "press.example", base_url: "https://press.example", kind: "press", trust_rank: 3, config: { adapter: "ical", feedUrl: "https://press.example/e.ics" } });
  const net = internet((u) => (u.host === "press.example" && u.pathname !== "/robots.txt" ? new Response(ics, { status: 200 }) : null));
  await runIngest(h.db, { ...opts, fetcher: net.fetcher });
  const rows = (await h.db.query("SELECT e.*, (SELECT count(*) FROM event_source_links l WHERE l.event_id = e.id)::int AS links FROM events e WHERE title ILIKE 'Piccolo Orso%' AND e.start_at < '2026-12-04T23:00:00+01' AND e.start_at >= '2026-12-04T00:00:00+01'")).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].links, 2);
  const t = new Date(rows[0].start_at);
  assert.equal(t.toISOString(), romeLocal(2026, 12, 4, 9, 0).toISOString()); // the official 09:00 beats press 10:00 (which had arrived later)
  assert.equal((await h.db.query("SELECT name FROM event_sources WHERE id = $1", [rows[0].primary_source_id])).rows[0].name, "Regio");
});

test("window: first run is a backfill to INGEST_HORIZON_END, then rolling 60 days", { skip }, async () => {
  await reset();
  const w1 = await resolveWindow(h.db, { now: NOW });
  assert.ok(w1.backfill);
  assert.equal(w1.to.toISOString(), romeLocal(2027, 1, 31, 23, 59).toISOString().replace(":00.000Z", ":59.999Z").replace(/:\d\d:\d\d\.\d{3}Z/, ":59:59.999Z"));
  await h.db.query("INSERT INTO app_state (key, value) VALUES ('ingest:backfill_done', '{}')");
  const w2 = await resolveWindow(h.db, { now: NOW });
  assert.ok(!w2.backfill);
  assert.equal(Math.round((w2.to.getTime() - w2.from.getTime()) / 86_400_000), 61);
  assert.ok(!(await resolveWindow(h.db, { now: NOW, to: "2026-12-10" })).backfill);
});

test("seed: sources start disabled without terms; manual exhibitions exist; seed is idempotent", { skip }, async () => {
  await reset();
  await h.db.query("TRUNCATE events CASCADE");
  await seedSources(h.db);
  const again = await seedSources(h.db);
  assert.equal(again.exhibitions, 0);
  const bad = await h.db.query("SELECT name FROM event_sources WHERE kind <> 'manual' AND (enabled OR terms_checked_at IS NOT NULL OR status = 'active')");
  assert.deepEqual(bad.rows, []);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE category = 'exhibition'")).rows[0].n, 3);
  const blocked = await h.db.query("SELECT name FROM event_sources WHERE city = 'parma' AND robots_ok = false ORDER BY name");
  assert.deepEqual(blocked.rows.map((r) => r.name).sort(), ["ParmaToday", "allevents.in Parma"]);
  const nul = await h.db.query("SELECT name, status FROM event_sources WHERE base_url IS NULL AND kind <> 'manual'");
  assert.ok(nul.rows.length >= 4 && nul.rows.every((r) => r.status === "disabled"));
  for (const s of (await h.db.query("SELECT * FROM event_sources")).rows) assert.ok(s.kind === "manual" || gateReason(s), s.name);
});

test("monitoring: <MIN events on the next 3 days, and a source with 0 events twice in a row", { skip }, async () => {
  await reset();
  const s = await addSource(h.db, regio);
  for (let i = 0; i < 2; i++) await h.db.query("INSERT INTO ingestion_runs (source_id, status, parsed) VALUES ($1,'ok',0)", [s.id]);
  const alerts = await monitoringAlerts(h.db, "parma", { now: NOW, minPerDay: 2 });
  assert.ok(alerts.some((a) => a.includes("Regio") && a.includes("0 событий")));
  assert.equal(alerts.filter((a) => a.includes("только 0")).length, 3);
});
