/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { COMMANDS } from "../bot/commands.ts";
import {
  buildSource, DEFAULT_DESCRIPTION_MODEL, DEFAULT_MAX_CALLS, describeInfo, describeOne, describePass, descriptionModel, estimateCostUsd, findEventId, maxCallsPerRun, redescribe,
  setManualDescription, validateDescription, type Candidate,
} from "./describe.ts";
import { CLARIFICATIONS, normalizeGenre } from "./genreMap.ts";
import { EXAMPLES, PROMPT_VERSION } from "./prompts/description.ts";
import { runIngest, upsertBatch } from "./ingest.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { parsePrice } from "./price.ts";
import { priceLabel } from "./format.ts";
import { seedVenues, validateSeedExhibitions } from "./venues.ts";
import { MANUAL_EXHIBITIONS } from "./sources.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
const NOW = romeLocal(2026, 12, 19, 10, 0);
const KEY = { ANTHROPIC_API_KEY: "sk-test" };

// ---- pure: configuration -------------------------------------------------------------------------
test("model: default is claude-sonnet-5-5, DESCRIPTION_MODEL overrides, EXTRACT_MODEL is not used", () => {
  assert.equal(DEFAULT_DESCRIPTION_MODEL, "claude-sonnet-5-5");
  assert.equal(descriptionModel({}), "claude-sonnet-5-5");
  assert.equal(descriptionModel({ EXTRACT_MODEL: "claude-opus-5-5" }), "claude-sonnet-5-5");
  assert.equal(descriptionModel({ DESCRIPTION_MODEL: "claude-sonnet-5-5" }), "claude-sonnet-5-5");
  assert.equal(descriptionModel({ DESCRIPTION_MODEL: "  " }), "claude-sonnet-5-5");
});
test("budget: DESCRIPTION_MAX_CALLS_PER_RUN defaults to 30; bad values fall back", () => {
  assert.equal(DEFAULT_MAX_CALLS, 30);
  assert.equal(maxCallsPerRun({}), 30);
  assert.equal(maxCallsPerRun({ DESCRIPTION_MAX_CALLS_PER_RUN: "5" }), 5);
  assert.equal(maxCallsPerRun({ DESCRIPTION_MAX_CALLS_PER_RUN: "0" }), 0);
  assert.equal(maxCallsPerRun({ DESCRIPTION_MAX_CALLS_PER_RUN: "abc" }), 30);
});
test("cost estimate uses tokens and the configurable price", () => {
  assert.equal(estimateCostUsd({}, 1_000_000, 0), 2); // default: Sonnet 5.5, $2 in / $10 out per million
  assert.equal(estimateCostUsd({}, 0, 1_000_000), 10);
  assert.equal(estimateCostUsd({ DESCRIPTION_PRICE_IN: "1", DESCRIPTION_PRICE_OUT: "5" }, 500_000, 100_000), 1); // env override
  assert.equal(estimateCostUsd({}, 1_000_000, 1_000_000, "claude-haiku-5-5"), 0.6); // a known cheaper model, for --model comparisons
  assert.equal(estimateCostUsd({ DESCRIPTION_PRICE_IN: "3", DESCRIPTION_PRICE_OUT: "4" }, 1_000_000, 1_000_000, "claude-haiku-5-5"), 7); // env wins over the table
});

// ---- pure: genre rules ---------------------------------------------------------------------------
const parts = (o: { category?: string | null; title?: string; text: string }) => ({ category: o.category ?? null, title: o.title ?? "Titolo", text: o.text });

test("genreMap normalises source wording to Russian", () => {
  const want: Record<string, string> = {
    opera: "опера", operetta: "оперетта", balletto: "балет", "concerto sinfonico": "симфонический концерт", "concerto strumentale": "инструментальный концерт",
    "spettacolo teatrale": "спектакль", mostra: "выставка", "DJ set": "DJ-сет",
  };
  for (const [k, v] of Object.entries(want)) assert.equal(normalizeGenre(k), v, k);
  assert.equal(normalizeGenre("qualcosa di strano"), null);
});
test("genre written in the category field passes the evidence check", () => {
  const p = parts({ category: "Opera lirica", title: "Tosca", text: "Tosca di Giacomo Puccini, regia di Mario Rossi. Teatro Regio, ore 20.30." });
  const r = validateDescription({ summary: "Опера Джакомо Пуччини «Тоска» в постановке Марио Росси.", evidence: ["Категория: Opera lirica", "Tosca di Giacomo Puccini, regia di Mario Rossi"] }, p);
  assert.equal(r.ok, true, JSON.stringify(r));
});
test("a genre guessed from the title only is rejected", () => {
  const p = parts({ title: "Il pipistrello - operetta di Strauss", text: "Una serata al Teatro Regio con il cast della stagione. Ore 20.30, biglietti in vendita online." });
  const r = validateDescription({ summary: "Оперетта Штрауса в Театро Реджо.", evidence: ["Una serata al Teatro Regio con il cast della stagione"] }, p);
  assert.equal(r.ok, false);
  assert.match((r as any).reason, /genre|title/i);
});
test("no genre in the source: a summary without a genre is fine, one with a genre is not", () => {
  const p = parts({ title: "Serata", text: "Una serata al Teatro Regio con il cast della stagione. Ore 20.30, biglietti in vendita online." });
  assert.equal(validateDescription({ summary: "Вечер в Театро Реджо с труппой сезона.", evidence: ["Una serata al Teatro Regio con il cast della stagione"] }, p).ok, true);
  assert.equal(validateDescription({ summary: "Опера в Театро Реджо с труппой сезона.", evidence: ["Una serata al Teatro Regio con il cast della stagione"] }, p).ok, false);
});
test("text vs category conflict: the text wins, the category is only a tie-breaker", () => {
  const ex = EXAMPLES[0]; // category "Opera", text says "Operetta"
  const p = parts({ category: "Opera", title: "Il pipistrello", text: "Operetta in tre atti, in lingua italiana, con orchestra e coro del teatro." });
  assert.equal(ex.source.includes("Operetta in tre atti"), true);
  assert.equal(validateDescription(ex.output, p).ok, true);
  const wrong = validateDescription({ summary: "Опера в трёх актах на итальянском языке.", evidence: ["Operetta in tre atti, in lingua italiana"] }, p);
  assert.equal(wrong.ok, false);
  // tie-breaker: the text names no genre, the category does
  const q = parts({ category: "Concerto", title: "Serata", text: "Musiche di Mozart e Haydn eseguite dal vivo. Ore 21, ingresso con prenotazione." });
  assert.equal(validateDescription({ summary: "Концерт: музыка Моцарта и Гайдна в живом исполнении.", evidence: ["Категория: Concerto", "Musiche di Mozart e Haydn eseguite dal vivo"] }, q).ok, true);
});
test("the first sentence must name the genre the source states", () => {
  const p = parts({ category: "Concerto", title: "Serata di musica da camera", text: "Concerto strumentale per quartetto d'archi." });
  assert.equal(validateDescription(EXAMPLES[1].output, p).ok, true);
  assert.equal(validateDescription({ summary: "Вечер камерной музыки. Инструментальный концерт для струнного квартета.", evidence: ["Concerto strumentale per quartetto d'archi"] }, p).ok, false);
});
test("clarifications (instrumental, orchestra, language) only when the source says so", () => {
  const p = parts({ category: "Concerto", title: "Serata", text: "Concerto per pianoforte. Ore 21." });
  assert.equal(validateDescription({ summary: "Концерт для фортепиано.", evidence: ["Concerto per pianoforte"] }, p).ok, true);
  assert.equal(validateDescription({ summary: "Инструментальный концерт для фортепиано.", evidence: ["Concerto per pianoforte"] }, p).ok, false);
  assert.equal(validateDescription({ summary: "Концерт для фортепиано с оркестром.", evidence: ["Concerto per pianoforte"] }, p).ok, false);
  assert.ok(CLARIFICATIONS.length >= 5);
});
test("other validation: length, markup, non-Russian, numbers, evidence must be verbatim", () => {
  const p = parts({ title: "Mostra", text: "Mostra fotografica dedicata alla città di Parma, aperta dal martedì alla domenica." });
  const ok = { summary: "Фотовыставка о городе Парма.", evidence: ["Mostra fotografica dedicata alla città di Parma"] };
  assert.equal(validateDescription(ok, p).ok, true);
  assert.equal(validateDescription({ ...ok, summary: "Выставка " + "о городе ".repeat(30) }, p).ok, false);
  assert.equal(validateDescription({ ...ok, summary: "Выставка <b>о городе</b>" }, p).ok, false);
  assert.equal(validateDescription({ ...ok, summary: "Photo exhibition about Parma." }, p).ok, false);
  assert.equal(validateDescription({ ...ok, summary: "Выставка о городе, 2030 фото." }, p).ok, false);
  assert.equal(validateDescription({ ...ok, evidence: ["Mostra inventata mai scritta"] }, p).ok, false);
  assert.equal(validateDescription({ summary: "", evidence: [] }, p).ok, false);
});
test("both few-shot examples are in the prompt and carry the prompt version", () => {
  assert.equal(EXAMPLES.length, 2);
  assert.equal(EXAMPLES[0].output.summary, "Оперетта в трёх актах на итальянском языке, в сопровождении оркестра и хора театра.");
  assert.equal(EXAMPLES[1].output.summary, "Инструментальный концерт для струнного квартета.");
  assert.match(PROMPT_VERSION, /^desc-v\d+$/);
  assert.equal(buildSource({ category: "Opera", title: "T", text: "X" }), "Категория: Opera\nНазвание: T\nТекст: X");
});

// ---- database ------------------------------------------------------------------------------------
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });

const PAGE_TEXT = "Il pipistrello. Operetta in tre atti, in lingua italiana, con orchestra e coro del teatro. Teatro Regio di Parma, ore 20.30.";
const page = (title: string, text = PAGE_TEXT) => `<html><head><title>x</title></head><body><nav>menu</nav><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
function fakeFetcher(pages: Record<string, string>, o: { disallow?: boolean } = {}) {
  const log = { gets: [] as string[] };
  const fetcher = {
    async allowed() { return o.disallow ? false : true; },
    async get(url: string) { log.gets.push(url); return pages[url] ? { url, status: 200, text: pages[url], hash: "h" } : { url, status: 404, text: "", hash: "h" }; },
    stats: () => ({ requests: log.gets.length }),
  };
  return { fetcher: fetcher as any, log };
}
// Fake Claude API: one answer per call, records every request body.
function fakeLlm(answer: (n: number, body: any) => { summary: string; evidence: string[] } | null, usage = { input_tokens: 700, output_tokens: 60 }) {
  const calls: any[] = [];
  const f = (async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const out = answer(calls.length, body);
    return new Response(JSON.stringify({ content: out ? [{ type: "tool_use", input: out }] : [], usage }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, f };
}
const GOOD = { summary: "Оперетта в трёх актах на итальянском языке, в сопровождении оркестра и хора театра.", evidence: ["Operetta in tre atti, in lingua italiana, con orchestra e coro del teatro"] };

let n = 0;
async function reset() {
  await h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state");
  return addSource(h.db, { name: "Teatro", domain: "teatro.example" });
}
async function ev(src: any, o: { title?: string; url?: string | null; desc?: string | null; by?: string | null; user?: boolean; day?: number } = {}) {
  const r = await h.db.query(
    `INSERT INTO events (city, title, start_at, place_name, fingerprint, primary_source_id, status, url, description_short, description_by, submitted_by_telegram_id)
     VALUES ('parma',$1,$2,'Teatro Regio',$3,$4,'ok',$5,$6,$7,$8) RETURNING id`,
    [o.title ?? "Il pipistrello", romeLocal(2026, 12, o.day ?? 22, 20, 30), `fp${++n}`, src.id, o.url === undefined ? "https://teatro.example/pip" : o.url, o.desc ?? null, o.by ?? null, o.user ? 5 : null],
  );
  return r.rows[0].id as string;
}
const row = async (id: string) => (await h.db.query("SELECT * FROM events WHERE id = $1", [id])).rows[0];
const cand = async (id: string): Promise<Candidate> => (await h.db.query("SELECT id, title, url, city, primary_source_id, description_short, description_by, description_source_hash FROM events WHERE id = $1", [id])).rows[0];

test("no ANTHROPIC_API_KEY: the pass is skipped silently, nothing is fetched or called", { skip }, async () => {
  const s = await reset();
  await ev(s);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => GOOD);
  assert.equal(await describePass(h.db, { env: {}, fetcher: w.fetcher, f: llm.f, now: NOW }), null);
  assert.equal(w.log.gets.length + llm.calls.length, 0);
  // and a whole ingest run works as before
  const rep = await runIngest(h.db, { city: "parma", now: NOW, fetcher: w.fetcher, describe: { env: {}, f: llm.f } });
  assert.equal(rep.descriptions, null);
});

test("writes a description: default model, only the parameters Sonnet 5.5 accepts, max_tokens 300; tokens and cost land in ingestion_runs", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  await h.db.query("INSERT INTO ingestion_runs (source_id, status, finished_at) VALUES ($1,'ok',now())", [s.id]);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => GOOD);
  const rep = await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.ok(rep);
  assert.equal(rep.written, 1);
  assert.equal(llm.calls.length, 1);
  const b = llm.calls[0];
  assert.equal(b.model, "claude-sonnet-5-5");
  // Sonnet 5.5 docs: no temperature/top_p/top_k (400), thinking:{disabled} is a 400 -> between_tools, forced tool_choice is a 400 -> auto
  assert.deepEqual([b.temperature, b.top_p, b.top_k], [undefined, undefined, undefined]);
  assert.deepEqual(b.thinking, { type: "between_tools" });
  assert.deepEqual(b.tool_choice, { type: "auto" });
  assert.equal(b.max_tokens, 300);
  assert.match(JSON.stringify(b.messages), /Категория: \(нет\)\\nНазвание: Il pipistrello\\nТекст: /);
  const e = await row(id);
  assert.equal(e.description_short, GOOD.summary);
  assert.equal(e.description_by, "llm");
  assert.deepEqual(e.description_evidence, GOOD.evidence);
  assert.equal(e.description_source_url, "https://teatro.example/pip");
  assert.equal(e.description_prompt_version, PROMPT_VERSION);
  assert.ok(e.description_source_hash);
  const run = (await h.db.query("SELECT * FROM ingestion_runs WHERE source_id = $1", [s.id])).rows;
  assert.equal(run.length, 1); // added to the run that was just made, not a new row
  assert.deepEqual([run[0].description_calls, run[0].input_tokens, run[0].output_tokens], [1, 700, 60]);
  assert.equal(Number(run[0].est_cost_usd), (700 * 2 + 60 * 10) / 1e6);
  assert.deepEqual([rep.inputTokens, rep.outputTokens, rep.model], [700, 60, "claude-sonnet-5-5"]);
  assert.deepEqual(rep.details[0].model, "claude-sonnet-5-5");
});

test("DESCRIPTION_MODEL changes the model of the request (Haiku 5.5: thinking disabled, forced tool)", { skip }, async () => {
  const s = await reset();
  await ev(s);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => GOOD);
  await describePass(h.db, { env: { ...KEY, DESCRIPTION_MODEL: "claude-haiku-5-5", EXTRACT_MODEL: "claude-opus-5-5" }, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(llm.calls[0].model, "claude-haiku-5-5");
  assert.deepEqual(llm.calls[0].thinking, { type: "disabled" });
  assert.equal(llm.calls[0].tool_choice.type, "tool");
  assert.equal(llm.calls[0].temperature, undefined);
});

test("failed validation = empty description, ONE call with the same model, no escalation, no retry", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => ({ summary: "Опера в трёх актах.", evidence: ["Operetta in tre atti"] })); // wrong genre
  const rep = await describePass(h.db, { env: { ...KEY, DESCRIPTION_MODEL: "claude-haiku-5-5" }, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(rep!.rejected, 1);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].model, "claude-haiku-5-5");
  const e = await row(id);
  assert.equal(e.description_short, null);
  assert.equal(e.description_by, null);
  assert.ok(e.description_source_hash); // the attempt is remembered
  // the tokens of the rejected call are still counted
  assert.equal(rep!.inputTokens, 700);
});

test("a model that returns nothing leaves the description empty", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => null);
  const rep = await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(rep!.rejected, 1);
  assert.equal((await row(id)).description_short, null);
});

test("one attempt per event: not retried within 7 days, same page hash is skipped, a changed page is tried again", { skip }, async () => {
  const s = await reset();
  const id = await ev(s, { day: 30 });
  const pages: Record<string, string> = { "https://teatro.example/pip": page("Il pipistrello") };
  const w = fakeFetcher(pages);
  const bad = fakeLlm(() => null);
  await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: bad.f, now: NOW });
  assert.equal(bad.calls.length, 1);
  const again = fakeLlm(() => GOOD);
  await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: again.f, now: new Date(NOW.getTime() + 86_400_000) });
  assert.equal(again.calls.length, 0, "not retried the next day");
  // a week later the pass looks again, but the page is the same: no call
  const later = new Date(NOW.getTime() + 8 * 86_400_000);
  await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: again.f, now: later });
  assert.equal(again.calls.length, 0, "same hash: skipped");
  // the page changed: tried again
  pages["https://teatro.example/pip"] = page("Il pipistrello", PAGE_TEXT + " Nuovo cast annunciato.");
  const r = await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: again.f, now: later });
  assert.equal(again.calls.length, 1);
  assert.equal(r!.written, 1);
  assert.equal((await row(id)).description_short, GOOD.summary);
});

test("budget: DESCRIPTION_MAX_CALLS_PER_RUN stops the pass", { skip }, async () => {
  const s = await reset();
  const pages: Record<string, string> = {};
  for (let i = 0; i < 5; i++) {
    pages[`https://teatro.example/e${i}`] = page(`Evento ${i}`, PAGE_TEXT.replace("Il pipistrello", `Evento ${i}`));
    await ev(s, { title: `Evento ${i}`, url: `https://teatro.example/e${i}`, day: 20 + i });
  }
  const w = fakeFetcher(pages);
  const llm = fakeLlm(() => GOOD);
  const rep = await describePass(h.db, { env: { ...KEY, DESCRIPTION_MAX_CALLS_PER_RUN: "2" }, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(llm.calls.length, 2);
  assert.equal(rep!.capped, true);
  assert.equal(rep!.calls, 2);
});

test("robots disallow or a failed fetch: description stays empty, the model is not called", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const llm = fakeLlm(() => GOOD);
  const blocked = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") }, { disallow: true });
  await describePass(h.db, { env: KEY, fetcher: blocked.fetcher, f: llm.f, now: NOW });
  assert.equal(blocked.log.gets.length, 0);
  const missing = fakeFetcher({});
  await describePass(h.db, { env: KEY, fetcher: missing.fetcher, f: llm.f, now: NOW });
  assert.equal(llm.calls.length, 0);
  assert.equal((await row(id)).description_short, null);
});

test("pages for the wrong event (title not on the page) are not sent to the model", { skip }, async () => {
  const s = await reset();
  await ev(s, { title: "Un altro titolo" });
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => GOOD);
  await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(llm.calls.length, 0);
});

test("manual, user and source-provided descriptions are never replaced; user-typed links are never fetched", { skip }, async () => {
  const s = await reset();
  const manual = await ev(s, { title: "M", desc: "Мой текст", by: "manual", url: "https://teatro.example/m" });
  const user = await ev(s, { title: "U", desc: "Текст автора", by: "user", url: "https://teatro.example/u" });
  const fromSource = await ev(s, { title: "S", desc: "Текст источника", url: "https://teatro.example/s" });
  const typed = await ev(s, { title: "T", user: true, url: "https://teatro.example/t" });
  const w = fakeFetcher({ "https://teatro.example/m": page("M"), "https://teatro.example/u": page("U"), "https://teatro.example/s": page("S"), "https://teatro.example/t": page("T") });
  const llm = fakeLlm(() => GOOD);
  await describePass(h.db, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(llm.calls.length, 0);
  assert.equal(w.log.gets.length, 0);
  assert.equal((await row(manual)).description_short, "Мой текст");
  assert.equal((await row(user)).description_short, "Текст автора");
  assert.equal((await row(fromSource)).description_short, "Текст источника");
  assert.equal((await row(typed)).description_short, null);
  // even a forced run refuses manual/user
  for (const id of [manual, user]) {
    const r = await redescribe(h.db, id, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
    assert.equal(r.status, "skipped");
  }
  const r = await describeOne(h.db, await cand(manual), { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW, force: true });
  assert.equal((await row(manual)).description_short, "Мой текст");
  assert.ok(r.status === "skipped" || r.status === "rejected" || r.status === "written");
  assert.equal(llm.calls.length <= 1, true);
  assert.equal((await row(manual)).description_by, "manual");
});

test("a source description replaces an LLM one but never a manual one (ingest merge)", { skip }, async () => {
  const s = await reset();
  const mk = (title: string, desc: string | null) => ({
    ev: { city: "parma", title, startAt: romeLocal(2026, 12, 23, 20, 0), endAt: null, allDay: false, placeName: "Teatro Regio", address: null, category: "theater", priceType: "unknown", priceFrom: null, priceTo: null, url: "https://teatro.example/x", descriptionShort: desc, sourceUrl: "https://teatro.example/x" },
    raw: { sourceUrl: "https://teatro.example/x", payload: { title }, hash: "h" + title + desc },
  }) as any;
  // llm description gets replaced by the source's own text
  await upsertBatch(h.db, s, null, [mk("Gala", null)]);
  const id = (await h.db.query("SELECT id FROM events WHERE title = 'Gala'")).rows[0].id;
  await h.db.query("UPDATE events SET description_short = 'Текст модели', description_by = 'llm', description_source_hash = 'x' WHERE id = $1", [id]);
  await upsertBatch(h.db, s, null, [mk("Gala", "Testo ufficiale del teatro")]);
  let e = await row(id);
  assert.equal(e.description_short, "Testo ufficiale del teatro");
  assert.equal(e.description_by, null);
  assert.equal(e.description_source_hash, null);
  // manual wins
  await setManualDescription(h.db, id, "Описание от админа", NOW);
  await upsertBatch(h.db, s, null, [mk("Gala", "Testo ufficiale nuovo")]);
  e = await row(id);
  assert.equal(e.description_short, "Описание от админа");
  assert.equal(e.description_by, "manual");
});

// ---- admin ---------------------------------------------------------------------------------------
const ENV = { ...KEY, TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", TELEGRAM_API_BASE: "http://tg.local" };
function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, f };
}
const msg = (text: string, id = 777, type: "private" | "group" = "private") => ({ message: { chat: { id, type }, from: { id }, text } });

test("/describe: manual text, ≤200 chars, no HTML, uuid or unique 8+ hex prefix; admin + private chat only", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  await handleUpdate(msg(`/describe ${id.slice(0, 8)} Оперетта Штрауса в трёх актах.`), ctx);
  assert.match(tg.calls.at(-1)!.body.text, /сохранено/i);
  let e = await row(id);
  assert.deepEqual([e.description_short, e.description_by], ["Оперетта Штрауса в трёх актах.", "manual"]);
  await handleUpdate(msg(`/describe ${id} ${"а".repeat(201)}`), ctx);
  assert.match(tg.calls.at(-1)!.body.text, /слишком длинно/);
  await handleUpdate(msg(`/describe ${id} <b>жирный</b>`), ctx);
  assert.match(tg.calls.at(-1)!.body.text, /Не сохранено/);
  assert.equal((await row(id)).description_short, "Оперетта Штрауса в трёх актах.");
  await handleUpdate(msg(`/describe zzzzzzzz текст`), ctx);
  assert.match(tg.calls.at(-1)!.body.text, /не найдено/);
  await handleUpdate(msg(`/describe`), ctx);
  assert.match(tg.calls.at(-1)!.body.text, /Использование/);
  // not the admin, or not a private chat: nothing is changed, no admin answer
  const before = tg.calls.length;
  await handleUpdate(msg(`/describe ${id} Взлом`, 5), ctx);
  await handleUpdate(msg(`/describe ${id} Взлом`, 777, "group"), ctx);
  e = await row(id);
  assert.equal(e.description_short, "Оперетта Штрауса в трёх актах.");
  for (const c of tg.calls.slice(before)) assert.ok(!/Взлом|сохранено/i.test(c.body.text));
});

test("an ambiguous id prefix is refused", { skip }, async () => {
  const s = await reset();
  const a = await ev(s, { title: "A" });
  assert.equal(await findEventId(h.db, a), a);
  assert.equal(await findEventId(h.db, a.slice(0, 7)), null); // too short
  assert.equal(await findEventId(h.db, "not-an-id"), null);
  await h.db.query("UPDATE events SET id = '11111111-aaaa-4aaa-8aaa-000000000001' WHERE id = $1", [a]);
  const b = await ev(s, { title: "B" });
  await h.db.query("UPDATE events SET id = '11111111-aaaa-4aaa-8aaa-000000000002' WHERE id = $1", [b]);
  assert.equal(await findEventId(h.db, "11111111"), null);
  assert.equal(await findEventId(h.db, "11111111-aaaa-4aaa-8aaa-000000000002"), "11111111-aaaa-4aaa-8aaa-000000000002");
});

test("/describe_info escapes everything; /redescribe refuses manual and uses the model for LLM descriptions", { skip }, async () => {
  const s = await reset();
  const id = await ev(s, { title: "Tosca <i>&</i>" });
  await h.db.query(
    "UPDATE events SET description_short = '<b>x</b>', description_by = 'llm', description_evidence = $2::jsonb, description_source_url = 'https://teatro.example/p?a=1&b=2' WHERE id = $1",
    [id, JSON.stringify(["quote <u>one</u>"])],
  );
  const tg = fakeTg();
  await handleUpdate(msg(`/describe_info ${id}`), { db: h.db, env: ENV, f: tg.f, now: NOW });
  const t = tg.calls.at(-1)!.body.text as string;
  assert.ok(!/<i>|<u>|<b>x/.test(t));
  assert.match(t, /Tosca &lt;i&gt;&amp;&lt;\/i&gt;/);
  assert.match(t, /a=1&amp;b=2/);
  assert.match(t, /quote &lt;u&gt;one&lt;\/u&gt;/);
  const info = await describeInfo(h.db, id);
  assert.equal(info.description_by, "llm");
  // manual: /redescribe refuses
  await setManualDescription(h.db, id, "Вручную", NOW);
  const llm = fakeLlm(() => GOOD);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const r = await redescribe(h.db, id, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(r.status, "skipped");
  assert.equal(llm.calls.length, 0);
});

test("/redescribe re-runs the model for an LLM description and replaces it", { skip }, async () => {
  const s = await reset();
  const id = await ev(s);
  await h.db.query("UPDATE events SET description_short = 'Старый текст', description_by = 'llm', description_source_hash = 'old' WHERE id = $1", [id]);
  const w = fakeFetcher({ "https://teatro.example/pip": page("Il pipistrello") });
  const llm = fakeLlm(() => GOOD);
  const r = await redescribe(h.db, id, { env: KEY, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(r.status, "written");
  assert.equal((await row(id)).description_short, GOOD.summary);
  const noKey = await redescribe(h.db, id, { env: {}, fetcher: w.fetcher, f: llm.f, now: NOW });
  assert.equal(noKey.status, "skipped");
});

test("the three commands are admin-only, hidden: in the registry, never in a menu", () => {
  for (const name of ["describe", "redescribe", "describe_info"]) {
    const c = COMMANDS.find((x) => x.name === name);
    assert.equal(c?.kind, "admin_hidden", name);
  }
});

// ---- user events / data file ---------------------------------------------------------------------
test("migration 0008 columns exist; user-written descriptions are marked 'user'", { skip }, async () => {
  const s = await reset();
  const id = await ev(s, { desc: "Описание автора", by: "user", user: true });
  assert.equal((await row(id)).description_by, "user");
  await assert.rejects(h.db.query("UPDATE events SET description_by = 'robot' WHERE id = $1", [id]));
});

test("data/exhibitions.json: the file is valid, price and description win and are marked manual", { skip }, async () => {
  assert.deepEqual(validateSeedExhibitions(), []);
  assert.deepEqual(validateSeedExhibitions([{ ...MANUAL_EXHIBITIONS[0], description: "<b>x</b>" }, { ...MANUAL_EXHIBITIONS[1], price: "boh" }]).length, 2);
  await reset();
  const file = { city: "parma", venues: [] } as any;
  await seedVenues(h.db, file);
  const amor = (await h.db.query("SELECT price_type, price_from, price_to, price_reduced FROM events WHERE title = 'AMOR LOCI'")).rows[0];
  assert.deepEqual([amor.price_type, Number(amor.price_from), Number(amor.price_to), Number(amor.price_reduced)], ["paid", 8, 8, 5]);
  // a hand-typed description in the file wins over the model and survives a re-seed
  const x = MANUAL_EXHIBITIONS.find((m) => m.title === "AMOR LOCI")!;
  (x as any).description = "Выставка в музее APE Parma.";
  try {
    await h.db.query("UPDATE events SET description_short = 'модель', description_by = 'llm' WHERE title = 'AMOR LOCI'");
    await seedVenues(h.db, file);
    const e = (await h.db.query("SELECT description_short, description_by FROM events WHERE title = 'AMOR LOCI'")).rows[0];
    assert.deepEqual([e.description_short, e.description_by], ["Выставка в музее APE Parma.", "manual"]);
  } finally {
    delete (x as any).description;
  }
  // nothing was invented for the others
  const others = (await h.db.query("SELECT count(*)::int n FROM events WHERE category = 'exhibition' AND title <> 'AMOR LOCI' AND description_short IS NOT NULL")).rows[0].n;
  assert.equal(others, 0);
});

// ---- digest ----------------------------------------------------------------------------------------
import { runDigest } from "./digest.ts";
test("digest: exhibitions do not count towards the minimum; with enough same-day events the exhibition block (with description) is printed", { skip }, async () => {
  const s = await reset();
  const day = 19;
  const ex = (await h.db.query(
    `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, category, price_type, price_from, price_to, price_reduced, url, description_short, fingerprint, primary_source_id, status)
     VALUES ('parma','AMOR LOCI',$1,$2,true,'APE Parma Museo','exhibition','paid',8,8,5,'https://example.org/amor','Выставка в музее APE Parma.','fpx',$3,'ok') RETURNING id`,
    [romeLocal(2026, 10, 22, 0), romeLocal(2027, 1, 31, 23, 59), s.id],
  )).rows[0].id;
  const one = async (title: string, hh: number) => h.db.query(
    `INSERT INTO events (city, title, start_at, place_name, category, fingerprint, primary_source_id, status) VALUES ('parma',$1,$2,'Teatro Regio','theater',$3,$4,'ok')`,
    [title, romeLocal(2026, 12, day, hh, 0), `fpd${title}`, s.id],
  );
  await one("Uno", 18);
  const tg = fakeTg();
  const env = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", TELEGRAM_API_BASE: "http://tg.local" };
  const skipped = await runDigest(h.db, "parma", { mode: "preview", now: NOW, env, fetchImpl: tg.f });
  assert.equal(skipped.status, "skipped"); // 1 same-day event + a running exhibition is not a digest
  assert.equal(skipped.count, 1);
  await one("Due", 20);
  const ok = await runDigest(h.db, "parma", { mode: "preview", now: NOW, env, fetchImpl: tg.f });
  assert.equal(ok.status, "preview");
  const text = ok.messages.join("\n");
  assert.match(text, /^🗓 <b>Сегодня в Парме · 19 декабря 2026<\/b>/);
  assert.match(text, /📍 APE Parma Museo\n<b>AMOR LOCI<\/b>\nВременная выставка · до 31 января 2027\nЦена: €8, ред\. €5\nВыставка в музее APE Parma\.\n🔗 <a href="https:\/\/example\.org\/amor">Подробнее<\/a>/);
  assert.ok(ex);
  assert.ok(text.length <= 4096);
  assert.ok(tg.calls.every((c) => c.body.disable_web_page_preview !== false && (c.body.link_preview_options?.is_disabled ?? c.body.disable_web_page_preview) !== false));
});

test("price «intero € 8; ridotto € 5» keeps both prices; «от» only for an open end", () => {
  const p = parsePrice("intero € 8; ridotto € 5");
  assert.deepEqual(p, { type: "paid", from: 8, to: 8, reduced: 5 });
  assert.equal(priceLabel({ priceType: p.type, priceFrom: p.from, priceTo: p.to, priceReduced: p.reduced }), "€8, ред. €5");
  assert.deepEqual(parsePrice("ridotto € 5, intero € 8"), p);
  assert.deepEqual(parsePrice("Biglietto intero 12 euro, ridotto 8 euro"), { type: "paid", from: 12, to: 12, reduced: 8 });
  // "от" only when the source says da / from
  const open = parsePrice("da € 10");
  assert.equal(priceLabel({ priceType: open.type, priceFrom: open.from, priceTo: open.to }), "от €10");
  assert.equal(priceLabel({ priceType: "paid", priceFrom: 5, priceTo: 8 }), "€5–8");
  const plain = parsePrice("€ 8");
  assert.equal(priceLabel({ priceType: plain.type, priceFrom: plain.from, priceTo: plain.to }), "€8");
  assert.equal(parsePrice("da € 10; ridotto € 6").to, null);
});
