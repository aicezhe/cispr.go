/* eslint-disable @typescript-eslint/no-explicit-any */
// `npm run describe`: selection, dry run, budget, manual descriptions, seed hook, official_url priority. Fake model and fake pages only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { formatBackfill, planBackfill, runBackfill, seedDescribeStep } from "./backfill.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { MANUAL_EXHIBITIONS } from "./sources.ts";
import { seedVenues } from "./venues.ts";
import { readFileSync } from "node:fs";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
const NOW = romeLocal(2026, 12, 19, 10, 0);
const KEY = { ANTHROPIC_API_KEY: "sk-test" };
let h: Awaited<ReturnType<typeof makeDb>>;
let src: any;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });

const GOOD = { summary: "Выставка работ, представленных в Парме.", evidence: ["Mostra di opere esposte a Parma"] };
const page = (t: string) => `<html><body><main><h1>${t}</h1><p>Mostra di opere esposte a Parma, aperta tutti i giorni dalle dieci alle diciotto. Ingresso da via Garibaldi.</p></main></body></html>`;
function world(pages: Record<string, string>, o: { disallow?: string[] } = {}) {
  const gets: string[] = [], checks: string[] = [], llm: any[] = [];
  const fetcher: any = {
    async allowed(u: string) { checks.push(u); return !(o.disallow ?? []).some((d) => u.includes(d)); },
    async get(u: string) { gets.push(u); return pages[u] ? { url: u, status: 200, text: pages[u], hash: "h" } : { url: u, status: 404, text: "", hash: "h" }; },
    stats: () => ({ requests: gets.length }),
  };
  const f = (async (_u: string, init: any) => {
    llm.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ content: [{ type: "tool_use", input: GOOD }], usage: { input_tokens: 500, output_tokens: 50 } }));
  }) as unknown as typeof fetch;
  return { fetcher, f, gets, checks, llm };
}
let n = 0;
async function reset() {
  await h.db.query("TRUNCATE event_sources, venues CASCADE; DELETE FROM app_state");
  src = await addSource(h.db, { name: "S", domain: "s.example" });
}
async function ev(title: string, o: { url?: string | null; end?: Date | null; start?: Date; cat?: string; desc?: string | null; by?: string | null; user?: boolean; venueId?: string | null; permanent?: boolean; tried?: Date; status?: string; city?: string } = {}) {
  return (await h.db.query(
    `INSERT INTO events (city, title, start_at, end_at, place_name, category, fingerprint, primary_source_id, status, url, description_short, description_by, submitted_by_telegram_id, venue_id, permanent, description_generated_at)
     VALUES ($1,$2,$3,$4,'P',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [o.city ?? "parma", title, o.start ?? romeLocal(2026, 12, 22, 20, 0), o.end ?? null, o.cat ?? "theater", `bf${++n}`, src.id, o.status ?? "ok", o.url === undefined ? `https://s.example/${n}` : o.url, o.desc ?? null, o.by ?? null, o.user ? 9 : null, o.venueId ?? null, o.permanent ?? false, o.tried ?? null],
  )).rows[0].id as string;
}
const pageFor = (titles: string[]) => Object.fromEntries(titles.map((t, i) => [`https://s.example/${n - titles.length + 1 + i}`, page(t)]));
const row = async (id: string) => (await h.db.query("SELECT * FROM events WHERE id = $1", [id])).rows[0];

test("selection: upcoming and running, empty description, protected ones listed as skipped with the reason", { skip }, async () => {
  await reset();
  const w = world({});
  await ev("Upcoming");
  await ev("Running exhibition", { cat: "exhibition", start: romeLocal(2026, 11, 1), end: romeLocal(2027, 2, 1, 23, 59), url: "https://s.example/run" });
  await ev("Ended", { start: romeLocal(2026, 12, 1, 20), end: null });
  await ev("Permanent", { cat: "exhibition", start: romeLocal(2020, 1, 1), end: null, permanent: true, url: "https://s.example/perm" });
  await ev("Manual", { desc: "Мой текст", by: "manual" });
  await ev("User text", { desc: "Текст автора", by: "user" });
  await ev("From source", { desc: "Testo del teatro" });
  await ev("No url", { url: null });
  await ev("Typed by a user", { user: true });
  await ev("Wrong city", { city: "milano" });
  await ev("Needs review", { status: "needs_review" });
  await ev("Hidden", { status: "rejected" });
  await ev("Tried yesterday", { tried: new Date(NOW.getTime() - 86_400_000) });
  await ev("Tried long ago", { tried: new Date(NOW.getTime() - 9 * 86_400_000) });
  const p = await planBackfill(h.db, { city: "parma", now: NOW, fetcher: w.fetcher });
  const by = Object.fromEntries(p.items.map((i) => [i.title, i]));
  for (const t of ["Upcoming", "Running exhibition", "Permanent", "Needs review", "Tried long ago"]) assert.equal(by[t]?.state, "candidate", t);
  assert.match(by["Manual"].reason!, /manual description present/);
  assert.match(by["User text"].reason!, /user description present/);
  assert.equal(by["No url"].reason, "no url");
  assert.match(by["Typed by a user"].reason!, /never fetched/);
  assert.match(by["Tried yesterday"].reason!, /tried on 2026-12-18/);
  for (const t of ["Ended", "From source", "Wrong city", "Hidden"]) assert.equal(by[t], undefined, `${t} is not listed`);
  assert.equal(p.alreadyDescribed, 1); // «From source»: counted, not listed
});

test("dry run: no model call, no page fetch; robots problems are reported", { skip }, async () => {
  await reset();
  await ev("Allowed"); await ev("Blocked", { url: "https://blocked.example/x" }); await ev("No url", { url: null });
  const w = world({}, { disallow: ["blocked.example"] });
  const rep = await runBackfill(h.db, { city: "parma", dry: true, live: true, now: NOW, env: KEY, fetcher: w.fetcher, f: w.f });
  assert.equal(rep.mode, "dry"); // --dry wins over --live
  assert.equal(w.llm.length, 0);
  assert.equal(w.gets.length, 0);
  const r = Object.fromEntries(rep.items.map((i) => [i.title, i.result]));
  assert.match(r["Allowed"], /would process/);
  assert.equal(r["Blocked"], "robots.txt disallows the page");
  assert.equal(r["No url"], "no url");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE description_short IS NOT NULL")).rows[0].n, 0);
  const text = formatBackfill(rep);
  assert.match(text, /DRY RUN \(no model calls\)/);
  assert.match(text, /no url: 1; robots: 1/);
});

test("live: writes grounded descriptions, prints the table, totals and tokens, logs usage in ingestion_runs; manual text untouched", { skip }, async () => {
  await reset();
  await h.db.query("INSERT INTO ingestion_runs (source_id, status, finished_at) VALUES ($1,'ok',now())", [src.id]);
  const a = await ev("Alpha"); const m = await ev("Manuale", { desc: "Мой текст", by: "manual" });
  const w = world({ [`https://s.example/${n - 1}`]: page("Alpha") });
  const rep = await runBackfill(h.db, { city: "parma", live: true, now: NOW, env: KEY, fetcher: w.fetcher, f: w.f });
  assert.equal(rep.mode, "live");
  assert.equal(rep.written, 1);
  assert.equal((await row(a)).description_short, GOOD.summary);
  assert.equal((await row(m)).description_short, "Мой текст");
  assert.equal(w.llm.length, 1);
  assert.deepEqual([rep.calls, rep.inputTokens, rep.outputTokens], [1, 500, 50]);
  const text = formatBackfill(rep);
  assert.match(text, /Alpha/);
  assert.match(text, /result: written/);
  assert.match(text, /description: Выставка работ.*\(evidence: 1\)/);
  assert.match(text, /calls: 1 · written 1 · rejected 0 · tokens in\/out: 500\/50 · estimated cost: \$0\.0015/);
  const run = (await h.db.query("SELECT description_calls, input_tokens, output_tokens FROM ingestion_runs WHERE source_id = $1", [src.id])).rows[0];
  assert.deepEqual([run.description_calls, run.input_tokens, run.output_tokens], [1, 500, 50]);
  // a rejected one is reported with its reason
  const b = await ev("Beta");
  const w2 = world({ [`https://s.example/${n}`]: page("Beta") });
  const bad = (async () => new Response(JSON.stringify({ content: [{ type: "tool_use", input: { summary: "Опера в трёх актах.", evidence: ["Mostra di opere esposte a Parma"] } }], usage: { input_tokens: 10, output_tokens: 5 } }))) as unknown as typeof fetch;
  const rep2 = await runBackfill(h.db, { city: "parma", live: true, now: NOW, env: KEY, fetcher: w2.fetcher, f: bad });
  assert.equal(rep2.rejected, 1);
  assert.match(rep2.items.find((i) => i.title === "Beta")!.result, /^rejected: /);
  assert.equal((await row(b)).description_short, null);
});

test("budget: --limit and DESCRIPTION_MAX_CALLS_PER_RUN stop the run; the rest is reported, not processed", { skip }, async () => {
  await reset();
  const titles: string[] = [];
  for (let i = 0; i < 5; i++) { titles.push(`Evento ${i}`); await ev(`Evento ${i}`, { start: romeLocal(2026, 12, 22 + i, 20) }); }
  const w = world(pageFor(titles));
  const rep = await runBackfill(h.db, { city: "parma", live: true, limit: 2, now: NOW, env: KEY, fetcher: w.fetcher, f: w.f });
  assert.equal(w.llm.length, 2);
  assert.equal(rep.capped, true);
  assert.equal(rep.items.filter((i) => /call limit 2 reached/.test(i.result)).length, 3);
  const w2 = world(pageFor(titles));
  await h.db.query("UPDATE events SET description_short = NULL, description_by = NULL, description_generated_at = NULL, description_source_hash = NULL");
  const rep2 = await runBackfill(h.db, { city: "parma", live: true, now: NOW, env: { ...KEY, DESCRIPTION_MAX_CALLS_PER_RUN: "3" }, fetcher: w2.fetcher, f: w2.f });
  assert.equal(w2.llm.length, 3);
  assert.equal(rep2.limit, 3);
});

test("live without ANTHROPIC_API_KEY: nothing is sent, the plan is shown with a note", { skip }, async () => {
  await reset();
  await ev("Alpha");
  const w = world({});
  const rep = await runBackfill(h.db, { city: "parma", live: true, now: NOW, env: {}, fetcher: w.fetcher, f: w.f });
  assert.equal(rep.mode, "dry");
  assert.match(rep.notes[0], /ANTHROPIC_API_KEY is not set/);
  assert.equal(w.llm.length + w.gets.length, 0);
});

test("retry rules: not within 7 days; --force with --ids ignores the wait (and only for the chosen ids)", { skip }, async () => {
  await reset();
  const a = await ev("Alpha", { tried: new Date(NOW.getTime() - 2 * 86_400_000) });
  await ev("Beta", { tried: new Date(NOW.getTime() - 2 * 86_400_000) });
  const w = world(pageFor(["Alpha", "Beta"]));
  const plain = await planBackfill(h.db, { city: "parma", now: NOW, fetcher: w.fetcher });
  assert.ok(plain.items.every((i) => i.state === "skip"));
  const forced = await planBackfill(h.db, { city: "parma", now: NOW, fetcher: w.fetcher, force: true, ids: [a] });
  assert.deepEqual(forced.items.map((i) => [i.title, i.state]), [["Alpha", "candidate"]]);
  const rep = await runBackfill(h.db, { city: "parma", live: true, force: true, ids: [a], now: NOW, env: KEY, fetcher: w.fetcher, f: w.f });
  assert.equal(rep.written, 1);
  assert.equal((await row(a)).description_by, "llm");
});

test("official_url is the first choice of page; without it an exhibition uses its venue's exhibitions page", { skip }, async () => {
  await reset();
  const file = JSON.parse(readFileSync(new URL("../../data/venues_parma.json", import.meta.url), "utf8"));
  const extra = { title: "AMOR LOCI Official", place: "APE Parma Museo", venue: "APE Parma Museo", start: "2026-10-22", end: "2027-01-31", verified: true, evidence: "x", official_url: "https://www.apeparmamuseo.it/mostre/amor-loci-ufficiale/" };
  MANUAL_EXHIBITIONS.push(extra);
  try {
    await seedVenues(h.db, file);
    await h.db.query("UPDATE events SET status = 'ok'");
    const w = world({});
    const p = await planBackfill(h.db, { city: "parma", now: NOW, fetcher: w.fetcher });
    const by = Object.fromEntries(p.items.map((i) => [i.title, i]));
    assert.equal(by["AMOR LOCI Official"].url, "https://www.apeparmamuseo.it/mostre/amor-loci-ufficiale/");
    assert.equal(by["AMOR LOCI Official"].urlKind, "event url");
    assert.equal(by["AMOR LOCI"].url, "https://www.apeparmamuseo.it/categoria_esposizioni/mostre/"); // same venue, no official_url: the venue's page
    assert.equal(by["AMOR LOCI"].urlKind, "venue exhibitions page");
    assert.equal(by["LEI"].reason, "no url"); // no venue page, no official_url
  } finally { MANUAL_EXHIBITIONS.pop(); }
});

test("seed hook: runs live only with ANTHROPIC_API_KEY and without --no-describe", { skip }, async () => {
  await reset();
  await ev("Alpha");
  const w = world(pageFor(["Alpha"]));
  assert.equal(await seedDescribeStep(h.db, { city: "parma", now: NOW, env: {}, fetcher: w.fetcher, f: w.f }), null);
  assert.equal(await seedDescribeStep(h.db, { city: "parma", now: NOW, env: KEY, noDescribe: true, fetcher: w.fetcher, f: w.f }), null);
  assert.equal(w.llm.length, 0);
  const rep = await seedDescribeStep(h.db, { city: "parma", now: NOW, env: KEY, fetcher: w.fetcher, f: w.f });
  assert.equal(rep?.mode, "live");
  assert.equal(rep?.written, 1);
  assert.equal(w.llm.length, 1);
});

test("--model overrides DESCRIPTION_MODEL for one run; the totals name the model", { skip }, async () => {
  await reset();
  await ev("Allowed");
  const w = world({});
  const rep = await runBackfill(h.db, { city: "parma", dry: true, now: NOW, env: { ...KEY, DESCRIPTION_MODEL: "claude-opus-5-5" }, model: "claude-haiku-5-5", fetcher: w.fetcher, f: w.f });
  assert.equal(rep.model, "claude-haiku-5-5");
  assert.match(formatBackfill(rep), /model claude-haiku-5-5 · calls: 0/);
  const env = await runBackfill(h.db, { city: "parma", dry: true, now: NOW, env: { ...KEY, DESCRIPTION_MODEL: "claude-opus-5-5" }, fetcher: w.fetcher, f: w.f });
  assert.equal(env.model, "claude-opus-5-5");
});
