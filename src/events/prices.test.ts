/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { describePass } from "./describe.ts";
import { priceLine, eventLine } from "./format.ts";
import { createPageCache } from "./pageCache.ts";
import { runPrices, formatPrices } from "./priceBackfill.ts";
import { sourceKind } from "./priceSources.ts";
import { modelParams } from "./llmParams.ts";
import { DEFAULT_PRICE_MODEL, pricePass, priceMaxCalls, priceModel, recheckDays, reprice, validatePrice } from "./prices.ts";
import { PRICE_PROMPT_VERSION } from "./prompts/price.ts";
import { setPrice } from "./curateAdmin.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
const NOW = romeLocal(2026, 12, 19, 10, 0);
const DAY = 86_400_000;
const KEY = { ANTHROPIC_API_KEY: "sk-test", TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", TELEGRAM_API_BASE: "http://tg.local" };

const TEXT = "Mostra Gandini del Grano. Biglietto intero € 10, ridotto € 7. Diritti di prevendita € 1,50. Aperta dal martedì alla domenica.";
const GOOD = { free: null, full: 10, reduced: 7, weekend: null, from_price: null, note: null, evidence: ["Biglietto intero € 10, ridotto € 7"] };

// ---- pure ----------------------------------------------------------------------------------------
test("config: model, calls, recheck days", () => {
  assert.equal(DEFAULT_PRICE_MODEL, "claude-sonnet-5-5");
  assert.equal(priceModel({}), "claude-sonnet-5-5");
  assert.equal(priceModel({ PRICE_MODEL: "claude-haiku-5-5" }), "claude-haiku-5-5");
  assert.equal(priceMaxCalls({}), 30);
  assert.equal(priceMaxCalls({ PRICE_MAX_CALLS_PER_RUN: "2" }), 2);
  assert.equal(recheckDays({}), 14);
  assert.equal(recheckDays({ PRICE_RECHECK_DAYS: "3" }), 3);
});
test("source kinds: ticket sellers and press are never official; the venue's own site is", () => {
  assert.equal(sourceKind("https://www.ticketone.it/x"), "ticketing");
  assert.equal(sourceKind("https://www.arte.it/mostra", { ownUrl: "https://www.arte.it/mostra" }), "aggregator");
  assert.equal(sourceKind("https://finestresullarte.info/a"), "press");
  assert.equal(sourceKind("https://complessopilotta.it/mostre/x"), "official");
  assert.equal(sourceKind("https://example.org/x", { venueUrls: ["https://example.org/"] }), "official");
  assert.equal(sourceKind("https://example.org/x"), "press");
});
test("validatePrice: a grounded price is accepted", () => {
  const r = validatePrice(GOOD, TEXT);
  assert.equal(r.kind, "price");
  assert.deepEqual((r as any).price, { type: "paid", from: 10, to: 10, reduced: 7, weekend: null, note: null, evidence: GOOD.evidence });
});
test("validatePrice: rejects an invented number, a non-verbatim quote, reduced > full, weekend < full, free with a price, no evidence, a note with a new number", () => {
  const rej = (o: any, text = TEXT) => { const r = validatePrice({ ...GOOD, ...o }, text); assert.equal(r.kind, "reject", JSON.stringify(o)); return (r as any).reason as string; };
  assert.match(rej({ full: 12 }), /not in any evidence/);
  assert.match(rej({ evidence: ["Biglietto intero € 12, ridotto € 7"], full: 12 }), /verbatim/);
  assert.match(rej({ full: 7, reduced: 10, evidence: ["Biglietto intero € 10, ridotto € 7"] }), /above full/);
  assert.match(rej({ weekend: 7, evidence: ["Biglietto intero € 10, ridotto € 7"] }), /below full/);
  assert.match(rej({ free: true }), /free=true together/);
  assert.match(rej({ evidence: [] }), /evidence/);
  assert.match(rej({ note: "дети до 14 лет бесплатно" , evidence: ["Biglietto intero € 10, ridotto € 7"] , reduced: 7 }) || "x", /./) ;
});
test("validatePrice: note numbers, range, none, free, from_price", () => {
  assert.equal(validatePrice({ ...GOOD, note: "ред. — до 14 лет" }, TEXT).kind, "reject"); // 14 is not in the evidence
  assert.equal(validatePrice({ ...GOOD, note: "ред. — для студентов" }, TEXT).kind, "price");
  assert.equal(validatePrice({ ...GOOD, full: 5000, reduced: null, evidence: ["Biglietto intero € 10"] }, TEXT).kind, "reject");
  assert.equal(validatePrice({ free: null, full: null, reduced: null, weekend: null, from_price: null, note: null, evidence: [] }, TEXT).kind, "none");
  const free = validatePrice({ free: true, full: null, reduced: null, weekend: null, from_price: null, note: null, evidence: ["Ingresso libero"] }, "Concerto. Ingresso libero fino a esaurimento posti.");
  assert.equal(free.kind, "price");
  assert.equal((free as any).price.type, "free");
  assert.equal(validatePrice({ free: true, full: null, reduced: null, weekend: null, from_price: null, note: null, evidence: ["Concerto"] }, "Concerto. Ingresso libero.").kind, "reject");
  const from = validatePrice({ free: null, full: null, reduced: null, weekend: null, from_price: 8, note: null, evidence: ["biglietti da € 8"] }, "Spettacolo, biglietti da € 8 in platea.");
  assert.deepEqual([(from as any).price.from, (from as any).price.to], [8, null]);
  assert.equal(validatePrice({ ...GOOD, from_price: 8 }, TEXT).kind, "reject"); // full + from_price
});
test("cards: «(уточняется)» only for an aggregator/press price; no «от» without price_from", () => {
  const e: any = { id: "1", title: "T", startAt: NOW, endAt: null, allDay: false, placeName: "P", category: "exhibition", priceType: "paid", priceFrom: 10, priceTo: 10, url: null };
  assert.equal(priceLine(e), "Цена: €10");
  assert.equal(priceLine({ ...e, priceUnconfirmed: true }), "Цена: €10 (уточняется)");
  assert.match(eventLine({ ...e, priceUnconfirmed: true }), /€10 \(уточняется\)/);
  assert.doesNotMatch(priceLine(e)!, /от/);
});

// ---- database ------------------------------------------------------------------------------------
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });

const page = (title: string, text = TEXT) => `<html><head><title>x</title></head><body><nav>menu</nav><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
function web(pages: Record<string, string>, o: { disallow?: boolean } = {}) {
  const log = { gets: [] as string[] };
  const fetcher = {
    async allowed() { return !o.disallow; },
    async get(url: string) { log.gets.push(url); return pages[url] ? { url, status: 200, text: pages[url], hash: "h" } : { url, status: 404, text: "", hash: "h" }; },
    stats: () => ({ requests: log.gets.length }),
  };
  return { fetcher: fetcher as any, log };
}
// one fetch for both services: the model and the Telegram API
function fake(answer: (n: number) => any) {
  const llm: any[] = [];
  const tg: any[] = [];
  const f = (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    if (String(url).includes("tg.local")) { tg.push(body); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }); }
    llm.push(body);
    const out = answer(llm.length);
    return new Response(JSON.stringify({ content: out ? [{ type: "tool_use", input: out }] : [], usage: { input_tokens: 500, output_tokens: 80 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { llm, tg, f };
}
let n = 0;
async function reset() {
  await h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state; DELETE FROM page_cache");
  return addSource(h.db, { name: "Teatro", domain: "pilotta.example" });
}
async function ev(src: any, o: { title?: string; url?: string | null; cat?: string; day?: number } = {}) {
  const r = await h.db.query(
    `INSERT INTO events (city, title, start_at, place_name, category, fingerprint, primary_source_id, status, url) VALUES ('parma',$1,$2,'Pilotta',$3,$4,$5,'ok',$6) RETURNING id`,
    [o.title ?? "Gandini del Grano", romeLocal(2026, 12, o.day ?? 22, 20, 30), o.cat ?? "exhibition", `pfp${++n}`, src.id, o.url === undefined ? "https://pilotta.example/m" : o.url],
  );
  return r.rows[0].id as string;
}
const row = async (id: string) => (await h.db.query("SELECT * FROM events WHERE id = $1", [id])).rows[0];
const URL1 = "https://pilotta.example/m";

test("a grounded price is written with its provenance; Sonnet 5.5 parameters, max_tokens 400; booking fee ignored", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano") });
  const m = fake(() => GOOD);
  const rep = await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(rep!.written, 1);
  const b = m.llm[0];
  assert.deepEqual([b.model, b.temperature, b.max_tokens], ["claude-sonnet-5-5", undefined, 400]);
  assert.deepEqual([b.thinking, b.tool_choice], [{ type: "between_tools" }, { type: "auto" }]);
  assert.equal(rep!.costUsd, (500 * 2 + 80 * 10) / 1e6); // 2 / 10 per million by default
  assert.match(b.system, /commission|booking fees/i);
  const e = await row(id);
  assert.deepEqual([e.price_type, Number(e.price_from), Number(e.price_to), Number(e.price_reduced)], ["paid", 10, 10, 7]);
  assert.deepEqual([e.price_by, e.price_source_url, e.price_source_kind, e.price_prompt_version], ["llm", URL1, "official", PRICE_PROMPT_VERSION]);
  assert.deepEqual(e.price_evidence, GOOD.evidence);
  assert.ok(e.price_source_hash && e.price_checked_at);
  assert.notEqual(Number(e.price_from), 1.5);
});

test("an invented number is rejected: the old price stays, the attempt is dated", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano") });
  const m = fake(() => ({ ...GOOD, full: 12 }));
  const rep = await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(rep!.rejected, 1);
  const e = await row(id);
  assert.equal(e.price_type, "unknown");
  assert.ok(e.price_checked_at);
});

test("«ingresso libero» → free", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano", "Mostra Gandini del Grano al Complesso della Pilotta. Ingresso libero, dal martedì alla domenica.") });
  const m = fake(() => ({ free: true, full: null, reduced: null, weekend: null, from_price: null, note: null, evidence: ["Ingresso libero"] }));
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal((await row(id)).price_type, "free");
});

test("manual prices (and /setprice) are never overwritten; /setprice sets price_by = manual", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano") });
  const m = fake(() => GOOD);
  await setPrice(h.db, id, "intero € 8; ridotto € 5");
  assert.equal((await row(id)).price_by, "manual");
  const rep = await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(m.llm.length, 0);
  assert.equal(rep!.calls, 0);
  const r = await reprice(h.db, id, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(r.status, "skipped");
  assert.equal(Number((await row(id)).price_from), 8);
});

test("official beats aggregator; a lower-ranked page never replaces a higher one", { skip }, async () => {
  const s = await reset();
  const id = await ev(s, { url: "https://www.arte.it/mostra" });
  const agg = "https://www.arte.it/mostra";
  const off = "https://complessopilotta.it/mostre/gandini";
  const pages: Record<string, string> = { [agg]: page("Gandini del Grano", "Gandini del Grano, mostra al Complesso della Pilotta. Biglietto intero € 12, ridotto € 8, aperta dal martedì alla domenica.") };
  const w = web(pages);
  const m = fake(() => (m.llm.at(-1).messages[0].content.includes("€ 12") ? { ...GOOD, full: 12, reduced: 8, evidence: ["Biglietto intero € 12, ridotto € 8"] } : GOOD));
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  let e = await row(id);
  assert.deepEqual([Number(e.price_from), e.price_source_kind], [12, "aggregator"]);
  // an official page appears among the source links
  pages[off] = page("Gandini del Grano");
  await h.db.query("INSERT INTO event_source_links (event_id, source_id, source_url) VALUES ($1,$2,$3)", [id, s.id, off]);
  await reprice(h.db, id, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  e = await row(id);
  assert.deepEqual([Number(e.price_from), e.price_source_kind, e.price_source_url], [10, "official", off]);
  // now only the aggregator is re-read: the official price stays
  const calls = m.llm.length;
  await reprice(h.db, id, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(Number((await row(id)).price_from), 10);
  assert.ok(m.llm.length - calls <= 1);
});

test("recheck every 14 days; an unchanged page costs no call; a changed price is announced to the admin", { skip }, async () => {
  const s = await reset();
  const id = await ev(s, { day: 30 });
  await h.db.query("UPDATE events SET permanent = true WHERE id = $1", [id]);
  const pages: Record<string, string> = { [URL1]: page("Gandini del Grano") };
  const w = web(pages);
  const m = fake(() => (m.llm.at(-1).messages[0].content.includes("€ 14") ? { ...GOOD, full: 14, reduced: 7, evidence: ["Biglietto intero € 14, ridotto € 7"] } : GOOD));
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(m.llm.length, 1);
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: new Date(NOW.getTime() + 10 * DAY) });
  assert.equal(m.llm.length, 1, "not before 14 days");
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: new Date(NOW.getTime() + 15 * DAY) });
  assert.equal(m.llm.length, 1, "page unchanged: no call");
  assert.equal(m.tg.length, 0);
  pages[URL1] = page("Gandini del Grano", "Mostra Gandini del Grano al Complesso della Pilotta, aperta dal martedì alla domenica. Biglietto intero € 14, ridotto € 7.");
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: new Date(NOW.getTime() + 30 * DAY) });
  assert.equal(m.llm.length, 2);
  assert.equal(Number((await row(id)).price_from), 14);
  assert.equal(m.tg.length, 1);
  assert.match(m.tg[0].text, /цена изменилась: Gandini del Grano €10, ред\. €7 -&gt; €14, ред\. €7/);
});

test("a failed re-check keeps the old price", { skip }, async () => {
  const s = await reset();
  const id = await ev(s, { day: 30 });
  await h.db.query("UPDATE events SET permanent = true WHERE id = $1", [id]);
  const pages: Record<string, string> = { [URL1]: page("Gandini del Grano") };
  const w = web(pages);
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: fake(() => GOOD).f, now: NOW });
  pages[URL1] = page("Gandini del Grano", "Mostra Gandini del Grano al Complesso della Pilotta, aperta dal martedì alla domenica. Nuovo prezzo: intero € 20.");
  const bad = fake(() => ({ ...GOOD, full: 99 }));
  const rep = await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: bad.f, now: new Date(NOW.getTime() + 15 * DAY) });
  assert.equal(rep!.rejected, 1);
  assert.equal(Number((await row(id)).price_from), 10);
  assert.equal(bad.tg.length, 0);
});

test("one fetch per url: the description step and the price step share the page cache", { skip }, async () => {
  const s = await reset();
  await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano", TEXT + " Una mostra fotografica al Complesso della Pilotta.") });
  const m = fake((k) => (k === 1 ? { summary: "Выставка в Комплексе Пилотта.", evidence: ["Una mostra fotografica al Complesso della Pilotta"] } : GOOD));
  const pages = createPageCache(h.db, w.fetcher);
  await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW, pages });
  const rep = await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: NOW, pages });
  assert.equal(w.log.gets.length, 1);
  assert.equal(rep!.written, 1);
  assert.equal((await h.db.query("SELECT count(*)::int AS c FROM page_cache")).rows[0].c, 1);
});

test("budget: PRICE_MAX_CALLS_PER_RUN stops the pass", { skip }, async () => {
  const s = await reset();
  await ev(s, { title: "Gandini del Grano", url: URL1 });
  await ev(s, { title: "Altra Mostra", url: "https://pilotta.example/b", day: 23 });
  const w = web({ [URL1]: page("Gandini del Grano"), "https://pilotta.example/b": page("Altra Mostra", "Altra Mostra. Biglietto intero € 10, ridotto € 7.") });
  const m = fake(() => GOOD);
  const rep = await pricePass(h.db, { env: { ...KEY, PRICE_MAX_CALLS_PER_RUN: "1" }, fetcher: w.fetcher, f: m.f, now: NOW });
  assert.equal(m.llm.length, 1);
  assert.equal(rep!.capped, true);
});

test("no key: skipped silently; --dry makes no model call and no page fetch, and lists items without a url", { skip }, async () => {
  const s = await reset();
  await ev(s);
  await ev(s, { title: "Senza link", url: null, cat: "music", day: 24 });
  const w = web({ [URL1]: page("Gandini del Grano") });
  const m = fake(() => GOOD);
  assert.equal(await pricePass(h.db, { env: {}, fetcher: w.fetcher, f: m.f, now: NOW }), null);
  const rep = await runPrices(h.db, { city: "parma", env: KEY, fetcher: w.fetcher, f: m.f, now: NOW, dry: true, live: true });
  assert.equal(m.llm.length, 0);
  assert.equal(w.log.gets.length, 0);
  assert.equal(rep.mode, "dry");
  const out = formatPrices(rep);
  assert.match(out, /DRY RUN/);
  assert.match(out, /no usable url: 1/);
  assert.match(out, /would process: 1/);
});

test("a price a source parser wrote replaces a model price and is not overwritten by the model", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano") });
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: fake(() => GOOD).f, now: NOW });
  const { upsertBatch } = await import("./ingest.ts");
  const e0 = await row(id);
  await upsertBatch(h.db, { ...s, trust_rank: 1 }, null, [{
    ev: { city: "parma", title: "Gandini del Grano", startAt: e0.start_at, endAt: null, allDay: false, placeName: "Pilotta", address: null, category: "exhibition", priceType: "paid", priceFrom: 9, priceTo: 9, url: URL1, descriptionShort: null, sourceUrl: URL1 } as any,
    raw: { sourceUrl: URL1, payload: {} } as any,
  }]);
  const e = await row(id);
  assert.deepEqual([Number(e.price_from), e.price_by, e.price_evidence], [9, "source", null]);
  const m = fake(() => GOOD);
  await pricePass(h.db, { env: KEY, fetcher: w.fetcher, f: m.f, now: new Date(NOW.getTime() + 20 * DAY) });
  assert.equal(m.llm.length, 0);
});

test("--model overrides the env for one run: dry-run plans and totals name the model; live requests use it", { skip }, async () => {
  const s = await reset();
  await ev(s);
  const w = web({ [URL1]: page("Gandini del Grano") });
  const m = fake(() => GOOD);
  const dry = await runPrices(h.db, { city: "parma", env: { ...KEY, PRICE_MODEL: "claude-opus-5-5" }, model: "claude-haiku-5-5", fetcher: w.fetcher, f: m.f, now: NOW, dry: true });
  assert.equal(dry.model, "claude-haiku-5-5");
  assert.match(formatPrices(dry), /model claude-haiku-5-5 · calls: 0/);
  const live = await runPrices(h.db, { city: "parma", env: KEY, model: "claude-haiku-5-5", fetcher: w.fetcher, f: m.f, now: NOW, live: true });
  assert.equal(m.llm[0].model, "claude-haiku-5-5");
  assert.deepEqual(m.llm[0].thinking, { type: "disabled" });
  assert.equal(live.costUsd, (500 * 0.1 + 80 * 0.5) / 1e6);
  assert.match(formatPrices(live), /estimated cost: \$0\.0001/);
});

test("modelParams: never a sampling parameter; Sonnet 5.5 gets between_tools + auto, unknown models get neither thinking nor a forced tool", () => {
  assert.deepEqual(modelParams("claude-sonnet-5-5", "t"), { thinking: { type: "between_tools" }, tool_choice: { type: "auto" } });
  assert.deepEqual(modelParams("claude-haiku-5-5", "t"), { thinking: { type: "disabled" }, tool_choice: { type: "tool", name: "t" } });
  assert.deepEqual(modelParams("claude-opus-5-5", "t"), { tool_choice: { type: "auto" } });
});
