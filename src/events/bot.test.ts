/* eslint-disable @typescript-eslint/no-explicit-any */
// Discovery, approval flow, admin bot and digest job, all against a throwaway DB and a fake Telegram API.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleUpdate, parseDateInput, sourcesText } from "./admin.ts";
import { approveSource, confirmTerms, domainForbidden, rejectSource, runDiscovery, discoveryDue } from "./discovery.ts";
import { runDigest } from "./digest.ts";
import { createFetcher } from "./fetcher.ts";
import { gateReason, runIngest } from "./ingest.ts";
import { seedSources } from "./seed.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });
const reset = () => h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state; DELETE FROM digest_posts; DELETE FROM discovery_runs");

// Fake Telegram: records every call.
function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, f };
}
const ENV = { TELEGRAM_BOT_TOKEN: "123:abc", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "bot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };

// ---- discovery
function web(pages: Record<string, string>) {
  const fetchImpl = (async (input: string) => {
    const u = new URL(String(input));
    if (u.pathname === "/robots.txt") return new Response("", { status: 404 });
    const p = pages[u.href];
    return p ? new Response(p, { status: 200 }) : new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
  return createFetcher({ fetchImpl, minIntervalMs: 0, sleep: async () => {}, retries: 0 });
}
const page = (t: string, d: string) => `<html><body><h1>${t}</h1><p>Il ${d} ore 21</p></body></html>`;
const NOW = romeLocal(2026, 12, 19, 6, 0);

test("discovery: only verified events count; an unknown domain with >=2 verified becomes ONE candidate; admin is asked", { skip }, async () => {
  await reset();
  const tg = fakeTg();
  const fetcher = web({
    "https://new.example/a": page("Festa del Gelato", "20 dicembre"),
    "https://new.example/b": page("Concerto di Natale", "21 dicembre"),
    "https://new.example/c": page("Pagina senza il titolo", "22 dicembre"), // title not in text
    "https://lonely.example/a": page("Evento solitario", "20 dicembre"), // only 1 verified
    "https://liar.example/a": page("Altro", "20 dicembre"),
    "https://liar.example/b": page("Altro ancora", "20 dicembre"),
  });
  const searcher = async () => [
    { title: "Festa del Gelato", date: "2026-12-20", url: "https://new.example/a" },
    { title: "Concerto di Natale", date: "2026-12-21", url: "https://new.example/b" },
    { title: "Un titolo inventato", date: "2026-12-22", url: "https://new.example/c" },
    { title: "Evento solitario", date: "2026-12-20", url: "https://lonely.example/a" },
    { title: "Inventato 1", date: "2026-12-20", url: "https://liar.example/a" }, // title not on page
    { title: "Inventato 2", date: "2026-12-20", url: "https://liar.example/b" },
    { title: "FB event", date: "2026-12-20", url: "https://www.facebook.com/events/1" },
    { title: "Wrong date", date: "2026-12-25", url: "https://new.example/a" }, // page says 20 dicembre
  ];
  const rep = await runDiscovery(h.db, { city: "parma", now: NOW, searcher, fetcher, env: ENV, fetchImpl: tg.f });
  assert.equal(rep.found, 8);
  assert.equal(rep.verified, 3);
  assert.deepEqual(rep.candidates.map((c) => c.domain), ["new.example"]);
  const c = (await h.db.query("SELECT * FROM event_sources WHERE domain = 'new.example'")).rows[0];
  assert.deepEqual([c.status, c.enabled, c.added_by, c.terms_checked_at], ["candidate", false, "discovery", null]);
  assert.equal(c.fetch_config.samples.length, 2);
  assert.equal(gateReason(c) !== null, true); // not fetched
  const msg = tg.calls.find((x) => x.method === "sendMessage")!.body;
  assert.equal(msg.chat_id, "777");
  assert.match(msg.text, /new\.example/);
  assert.deepEqual(msg.reply_markup.inline_keyboard[0].map((b: any) => b.text), ["Включить", "Отклонить"]);
  assert.equal((await h.db.query("SELECT candidates_created c FROM discovery_runs")).rows[0].c, 1);

  // second run: no duplicate candidate, no second message
  tg.calls.length = 0;
  const again = await runDiscovery(h.db, { city: "parma", now: NOW, searcher, fetcher, env: ENV, fetchImpl: tg.f });
  assert.equal(again.candidates.length, 0);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM event_sources WHERE domain = 'new.example'")).rows[0].n, 1);
  assert.equal(tg.calls.length, 0);
});

test("discovery: no LLM_SEARCH_ENABLED = no search; due only every 10 days", { skip }, async () => {
  await reset();
  const rep = await runDiscovery(h.db, { city: "parma", now: NOW, env: {} });
  assert.equal(rep.found, 0);
  assert.equal(await discoveryDue(h.db, new Date(NOW.getTime() + 5 * 86_400_000)), false);
  assert.equal(await discoveryDue(h.db, new Date(NOW.getTime() + 10 * 86_400_000)), true);
  assert.ok(domainForbidden("www.facebook.com") && domainForbidden("instagram.com") && domainForbidden("www.google.com") && domainForbidden("www.eventbrite.it"));
  assert.ok(!domainForbidden("comune.parma.it"));
});

test("approval flow: Включить -> asks about terms -> terms_checked_at; Отклонить -> never fetched again", { skip }, async () => {
  await reset();
  const s = await addSource(h.db, { name: "cand", domain: "cand.example", base_url: "https://cand.example", status: "candidate", enabled: false, terms: false, config: { adapter: "ical" } });
  const r = await addSource(h.db, { name: "rej", domain: "rej.example", base_url: "https://rej.example", status: "candidate", enabled: false, terms: false, config: { adapter: "ical" } });
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f };
  const cbq = (data: string, from = 777) => ({ callback_query: { id: "q", from: { id: from }, data, message: { chat: { id: 777 }, message_id: 5 } } });

  await handleUpdate(cbq(`src:approve:${s.id}`, 999), ctx); // not the admin
  assert.equal((await h.db.query("SELECT status FROM event_sources WHERE id = $1", [s.id])).rows[0].status, "candidate");

  await handleUpdate(cbq(`src:approve:${s.id}`), ctx);
  let row = (await h.db.query("SELECT * FROM event_sources WHERE id = $1", [s.id])).rows[0];
  assert.deepEqual([row.status, row.enabled, row.terms_checked_at], ["active", true, null]);
  assert.match(gateReason(row)!, /terms/); // still not fetched
  const ask = tg.calls.filter((c) => c.method === "sendMessage").pop()!.body;
  assert.match(ask.text, /условия/);
  assert.equal(ask.reply_markup.inline_keyboard[0][0].callback_data, `src:terms:${s.id}`);

  await handleUpdate(cbq(`src:terms:${s.id}`), ctx);
  row = (await h.db.query("SELECT * FROM event_sources WHERE id = $1", [s.id])).rows[0];
  assert.ok(row.terms_checked_at);
  assert.equal(gateReason(row), null);

  await handleUpdate(cbq(`src:reject:${r.id}`), ctx);
  const rej = (await h.db.query("SELECT * FROM event_sources WHERE id = $1", [r.id])).rows[0];
  assert.deepEqual([rej.status, rej.enabled], ["rejected", false]);
  let fetched = 0;
  const fetcher = createFetcher({ fetchImpl: (async () => { fetched++; return new Response("", { status: 404 }); }) as unknown as typeof fetch, minIntervalMs: 0, retries: 0 });
  // a rejected source stays rejected even if somebody flips the flags by hand
  await h.db.query("UPDATE event_sources SET enabled = true, terms_checked_at = now() WHERE id = $1", [r.id]);
  const rep = await runIngest(h.db, { from: "2026-12-19", to: "2026-12-31", now: NOW, fetcher, onlySource: "rej" });
  assert.equal(rep.sources[0].status, "skipped");
  assert.equal(fetched, 0);
  // helpers are no-ops on the wrong state
  assert.equal(await approveSource(h.db, r.id), null);
  assert.equal(await rejectSource(h.db, "00000000-0000-0000-0000-000000000000"), false);
  assert.equal(await confirmTerms(h.db, r.id), false);
});

// ---- admin bot
test("admin commands are admin-only; /sources lists; /addevent dialog saves a manual event with rank 0", { skip }, async () => {
  await reset();
  await seedSources(h.db);
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  const say = (text: string, id = 777) => handleUpdate({ message: { chat: { id }, from: { id }, text } }, ctx);

  await say("/sources", 1);
  assert.equal(tg.calls.length, 0); // stranger: silence
  await say("/sources");
  assert.match(tg.calls[0].body.text, /Teatro Regio di Parma/);
  assert.match(await sourcesText(h.db), /ParmaToday/);

  for (const t of ["/addevent", "Aperitivo jazz", "2026-12-26", "19:30", "Bar Centrale", "gratis", "-"]) await say(t);
  assert.match(tg.calls.at(-1)!.body.text, /Сохранено/);
  const e = (await h.db.query("SELECT e.*, s.trust_rank FROM events e JOIN event_sources s ON s.id = e.primary_source_id WHERE e.title = 'Aperitivo jazz'")).rows[0];
  assert.equal(e.trust_rank, 0);
  assert.equal(e.place_name, "Bar Centrale");
  assert.equal(new Date(e.start_at).toISOString(), romeLocal(2026, 12, 26, 19, 30).toISOString());
  assert.equal(e.price_type, "unknown"); // "gratis" is not one of the recognised phrases: never guessed

  for (const t of ["/addevent", "Xyz", "32.13.2026", "-", "Place", "-", "-"]) await say(t);
  assert.match(tg.calls.at(-1)!.body.text, /Не сохранено: неверная дата/);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE title = 'Xyz'")).rows[0].n, 0);
  assert.equal(parseDateInput("26.12.2026"), "2026-12-26");
  assert.equal(parseDateInput("2026-02-30"), null);
});

// ---- digest job
async function addEvents(n: number, day = 19) {
  const src = await addSource(h.db, { name: "S" + Math.random(), domain: Math.random() + ".example", trust_rank: 1 });
  for (let i = 0; i < n; i++)
    await h.db.query(
      "INSERT INTO events (city, title, start_at, place_name, fingerprint, primary_source_id, url, price_type) VALUES ('parma',$1,$2,'Teatro Regio',$3,$4,'https://e.example/'||$5,'free')",
      [`Evento ${i}`, romeLocal(2026, 12, day, 10 + i, 0), `fp${Math.random()}`, src.id, i],
    );
}

test("digest: preview goes to the admin only; publish is DRY by default; posts only with DIGEST_POST_ENABLED=true; once per day", { skip }, async () => {
  await reset();
  await h.db.query("TRUNCATE events CASCADE");
  await addEvents(3);
  const tg = fakeTg();
  const env = { ...ENV, DIGEST_CHAT_PARMA: "-100500" };

  const p = await runDigest(h.db, "parma", { mode: "preview", now: NOW, env, fetchImpl: tg.f });
  assert.equal(p.status, "preview");
  assert.deepEqual(tg.calls.map((c) => c.body.chat_id), ["777"]);
  assert.match(tg.calls[0].body.text, /Сегодня в Парме/);
  assert.equal(tg.calls[0].body.parse_mode, "HTML");
  assert.equal(tg.calls[0].body.reply_markup.inline_keyboard[0][0].text, "Найти компанию");

  tg.calls.length = 0;
  const dry = await runDigest(h.db, "parma", { mode: "publish", now: NOW, env, fetchImpl: tg.f }); // DIGEST_POST_ENABLED unset
  assert.equal(dry.status, "preview");
  assert.match(dry.reason!, /DIGEST_POST_ENABLED/);
  assert.deepEqual(tg.calls.map((c) => c.body.chat_id), ["777"]); // never the chat

  tg.calls.length = 0;
  const live = { ...env, DIGEST_POST_ENABLED: "true" };
  assert.equal((await runDigest(h.db, "parma", { mode: "publish", now: NOW, env: live, fetchImpl: tg.f })).status, "sent");
  assert.deepEqual(tg.calls.map((c) => c.body.chat_id), ["-100500"]);
  assert.equal((await runDigest(h.db, "parma", { mode: "publish", now: NOW, env: live, fetchImpl: tg.f })).reason, "already sent today");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM digest_posts WHERE status = 'sent'")).rows[0].n, 1);
});

test("digest: fewer than 2 events = skipped, admin notified, nothing posted", { skip }, async () => {
  await reset();
  await h.db.query("TRUNCATE events CASCADE");
  await addEvents(1);
  const tg = fakeTg();
  const out = await runDigest(h.db, "parma", { mode: "publish", now: NOW, env: { ...ENV, DIGEST_CHAT_PARMA: "-1", DIGEST_POST_ENABLED: "true" }, fetchImpl: tg.f });
  assert.equal(out.status, "skipped");
  assert.deepEqual(tg.calls.map((c) => c.body.chat_id), ["777"]);
  assert.match(tg.calls[0].body.text, /пропущен/);
  assert.equal((await h.db.query("SELECT status FROM digest_posts")).rows[0].status, "skipped");
});

test("digest reads only the DB: no network at all", { skip }, async () => {
  await reset();
  await h.db.query("TRUNCATE events CASCADE");
  await addEvents(2);
  const real = globalThis.fetch;
  let outbound = 0;
  globalThis.fetch = (async () => { outbound++; throw new Error("no network in digest"); }) as typeof fetch;
  try {
    const tg = fakeTg();
    await runDigest(h.db, "parma", { mode: "preview", now: NOW, env: ENV, fetchImpl: tg.f });
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(outbound, 0);
});
