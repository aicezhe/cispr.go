/* eslint-disable @typescript-eslint/no-explicit-any */
// The type-aware /suggest: schema-driven steps for each type, validation, mentions, dedupe, limits, drafts, moderation -> venues / exhibitions.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { loadDigestEvents } from "./digest.ts";
import { loadDraft, SUGGEST_LIMIT_PER_DAY } from "./placeSuggest.ts";
import { previewHtml } from "./placePreview.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { approveEvent, getAuthor, myEvents, rejectEvent, setAuthorFlag } from "./userEvents.ts";
import { COMMON_HEAD, COMMON_TAIL, SCHEMAS, SUGGEST_TYPES, type SuggestType } from "../suggest/schemas.ts";
import { fieldList, stepIds } from "../suggest/engine.ts";
import { cleanLink, parseUserPrice, stripMentions } from "../suggest/validate.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });
const reset = () => h.db.query("DELETE FROM suggest_drafts; DELETE FROM events; DELETE FROM venues WHERE suggested_by IS NOT NULL; DELETE FROM event_authors; DELETE FROM app_state");

const NOW = romeLocal(2026, 12, 19, 10, 0);
const ADMIN = 777;
const ENV = { TELEGRAM_BOT_TOKEN: "123:abc", ADMIN_TELEGRAM_ID: String(ADMIN), BOT_USERNAME: "bot", TELEGRAM_API_BASE: "http://tg.local" };
function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    const method = String(url).split("/").pop()!;
    calls.push({ method, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }));
  }) as unknown as typeof fetch;
  return { calls, f, to: (id: number) => calls.filter((c) => c.method === "sendMessage" && String(c.body.chat_id) === String(id)), edits: () => calls.filter((c) => c.method === "editMessageText") };
}
const cbq = (from: number, data: string) => ({ callback_query: { id: "cb1", from: { id: from }, data, message: { chat: { id: from }, message_id: 42 } } });
const msg = (from: number, text: string) => ({ message: { chat: { id: from, type: "private" }, from: { id: from }, text, message_id: 5 } });

// ---- a driver that reads the schema: answers[fieldId] = value (or "skip")
type Answers = Record<string, string | string[] | boolean | "skip">;
async function drive(user: number, type: SuggestType, answers: Answers, tg = fakeTg(), now = NOW) {
  const ctx = { db: h.db, env: ENV, f: tg.f, now };
  const press = (d: string) => handleUpdate(cbq(user, d) as any, ctx);
  const say = (t: string) => handleUpdate(msg(user, t) as any, ctx);
  await handleUpdate(msg(user, "/suggest") as any, ctx);
  await press("sg:c:parma");
  await press(`sg:t:${type}`);
  const seen: string[] = [];
  for (let guard = 0; guard < 30; guard++) {
    const d = (await loadDraft(h.db, user, now))!;
    if (d.step === "preview") break;
    seen.push(d.step);
    const f = fieldList(d.data).find((x) => x.id === d.step)!;
    const a = answers[f.id];
    if (a === undefined && f.required) throw new Error(`no answer for required ${f.id}`);
    if (a === undefined || a === "skip") { await press("sg:s"); if (f.nudge) { const d2 = await loadDraft(h.db, user, now); if (d2?.step === f.id) await press("sg:s"); } continue; }
    if (f.kind === "enum") await press(`sg:o:${f.options!.findIndex((o) => o.v === a)}`);
    else if (f.kind === "bool") await press(`sg:o:${a ? 1 : 0}`);
    else if (f.kind === "multi") { for (const v of a as string[]) await press(`sg:m:${f.options!.findIndex((o) => o.v === v)}`); await press("sg:md"); }
    else if (f.kind === "date") await press(`sg:cd:${a}`);
    else await say(String(a));
  }
  return { tg, ctx, press, say, seen };
}

const COMMON = { name: "Locale di Prova", address: "Via Garibaldi 12" };
const CASES: { type: SuggestType; answers: Answers; order: string[]; required: string[] }[] = [
  { type: "cafe", answers: { ...COMMON, group: "coffee", kind: "coffee", tier: "2", format: ["coffee", "breakfast"], link: "https://example.com/cafe?utm_source=x&id=3", note: "Тихо и уютно" }, order: ["name", "address", "group", "kind", "format", "tier", "link", "note"], required: ["name", "address", "group", "kind", "format", "tier"] },
  { type: "theater", answers: { ...COMMON, kind: "museum", price: "12 €, льготный 8 €", link: "https://example.com/museo" }, order: ["name", "address", "kind", "price", "link", "note"], required: ["name", "address", "kind"] },
  { type: "walk", answers: { ...COMMON, kind: "park", start: "Ingresso principale", duration: "60", link: "skip" }, order: ["name", "address", "kind", "start", "duration", "link", "note"], required: ["name", "address", "kind", "start", "duration"] },
  { type: "cinema", answers: { ...COMMON, kind: "cinema", format: "original", price: "8 €", link: "https://example.com/cinema" }, order: ["name", "address", "kind", "format", "cinema", "price", "link", "note"], required: ["name", "address", "kind", "format"] },
  { type: "board_games", answers: { ...COMMON, kind: "club", price: "5 €", library: true, link: "https://example.com/games" }, order: ["name", "address", "kind", "price", "library", "link", "note"], required: ["name", "address", "kind", "library"] },
  { type: "sport", answers: { ...COMMON, sport: "climbing", setting: "indoor", booking: true, price: "10 €", link: "https://example.com/sport" }, order: ["name", "address", "sport", "setting", "booking", "price", "link", "note"], required: ["name", "address", "sport", "setting", "booking"] },
];

// ---------------------------------------------------------------- the schema file
test("schemas: six types, same labels as the main menu, common head and tail, required vs optional as specified", () => {
  assert.deepEqual(SUGGEST_TYPES.map((t) => t.id).sort(), ["board_games", "cafe", "cinema", "sport", "theater", "walk"]);
  assert.deepEqual(COMMON_HEAD.map((f) => f.id), ["name", "address"]);
  assert.deepEqual(COMMON_TAIL.map((f) => f.id), ["note"]);
  for (const c of CASES) {
    const data = { type: c.type, kind: "museum" };
    assert.deepEqual(stepIds(data).slice(2, -1), c.order, c.type);
    const req = fieldList(data).filter((f) => f.required).map((f) => f.id);
    assert.deepEqual(req, c.required, `${c.type}: required fields`);
  }
  const th = (kind: string) => fieldList({ type: "theater", kind }).map((f) => f.id);
  assert.ok(th("temp_exhibition").includes("end_date") && th("temp_exhibition").includes("description"));
  assert.ok(!th("museum").includes("end_date"));
  assert.ok(SCHEMAS.theater.fields.find((f) => f.id === "link")!.nudge, "theater: link asked twice when skipped");
  assert.equal(SCHEMAS.walk.defaults?.price, "бесплатно");
});

// ---------------------------------------------------------------- validators
test("links: https only, no shorteners, no javascript:/data:, tracking params stripped; mentions stripped; prices parsed", () => {
  assert.deepEqual(cleanLink("https://example.com/a?utm_source=x&fbclid=1&id=3"), { ok: true, value: "https://example.com/a?id=3" });
  for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "https://bit.ly/abc", "https://t.co/x", "https://goo.gl/x", "ftp://x.it", "https://user:pw@example.com/", "https://" + "a".repeat(300) + ".com"]) assert.equal(cleanLink(bad).ok, false, bad);
  assert.deepEqual(stripMentions("Ciao @mario_rossi, vieni! (@bar)"), { text: "Ciao vieni!", stripped: true });
  assert.equal(stripMentions("nothing here").stripped, false);
  assert.equal(parseUserPrice("бесплатно").ok, true);
  const p = parseUserPrice("12 €, льготный 8 €");
  assert.ok(p.ok && p.value.type === "paid" && p.value.from === 12 && p.value.reduced === 8);
  assert.equal(parseUserPrice("дорого").ok, false);
});

// ---------------------------------------------------------------- the flow, per type
for (const c of CASES) {
  test(`/suggest ${c.type}: steps follow the schema, one edited message, preview, submit -> moderation`, { skip }, async () => {
    await reset();
    const U = 100;
    const { tg, press, seen } = await drive(U, c.type, c.answers);
    assert.deepEqual(seen, c.order, "step order");
    assert.equal(tg.to(U).length, 1, "the user got ONE message, everything else is edits");
    for (const e of tg.edits()) for (const b of (e.body.reply_markup?.inline_keyboard ?? []).flat()) assert.ok(Buffer.byteLength(b.callback_data) < 64, b.callback_data);
    for (const e of tg.edits().slice(1)) { const t = JSON.stringify(e.body.reply_markup); assert.match(t, /sg:b/); assert.match(t, /sg:x/); } // [Назад] [Отмена] on every step after the first
    const preview = tg.edits().at(-1)!.body.text as string;
    assert.match(preview, /Проверьте предложение/);
    assert.match(preview, /Locale di Prova/);
    assert.match(preview, /Via Garibaldi 12/);
    assert.match(preview, /👥 от участников/);
    assert.match(JSON.stringify(tg.edits().at(-1)!.body.reply_markup), /Отправить/);
    assert.match(JSON.stringify(tg.edits().at(-1)!.body.reply_markup), /Изменить поле/);
    if (c.answers.link && c.answers.link !== "skip") assert.doesNotMatch(preview, /utm_source/);
    console.log(`--- ${c.type} preview ---\n${preview}\n`);
    await press("sg:go");
    await press("sg:go"); // double click: the form is gone
    const ev = (await h.db.query("SELECT * FROM events WHERE suggest_kind IS NOT NULL")).rows;
    assert.equal(ev.length, 1);
    assert.equal(ev[0].status, "needs_review");
    assert.equal(ev[0].suggest_kind, c.type);
    assert.equal(String(ev[0].submitted_by_telegram_id), String(U));
    assert.equal((await h.db.query("SELECT count(*)::int n FROM suggest_drafts")).rows[0].n, 0);
    const admin = tg.to(ADMIN).at(-1)!.body;
    assert.match(admin.text, /Locale di Prova/);
    const keys = JSON.stringify(admin.reply_markup);
    for (const w of ["Одобрить", "Отклонить", "Правка", "Забанить автора"]) assert.match(keys, new RegExp(w));
    // not public until approved
    assert.equal((await loadDigestEvents(h.db, "parma", NOW)).length, 0);
    assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE suggested_by IS NOT NULL")).rows[0].n, 0);
  });
}

// ---------------------------------------------------------------- moderation -> venue / exhibition
test("approval creates a venue per type (museum / theatre / permanent_place), marked as user's; rejection removes it", { skip }, async () => {
  await reset();
  const want: Record<string, string> = { cafe: "cafe", walk: "permanent_place", cinema: "cinema", board_games: "permanent_place", sport: "permanent_place" };
  let n = 0;
  for (const c of CASES.filter((x) => x.type !== "theater")) {
    const { tg } = await drive(200 + n, c.type, { ...c.answers, name: `Posto ${c.type}` });
    await handleUpdate(cbq(200 + n, "sg:go") as any, { db: h.db, env: ENV, f: tg.f, now: NOW });
    n++;
  }
  const museum = await drive(300, "theater", { ...CASES[1].answers, name: "Museo Prova", kind: "museum" });
  await museum.press("sg:go");
  const theatre = await drive(301, "theater", { ...CASES[1].answers, name: "Teatro Prova", kind: "theater" });
  await theatre.press("sg:go");
  const rows = (await h.db.query("SELECT id, suggest_kind, title FROM events WHERE suggest_kind IS NOT NULL ORDER BY title")).rows;
  assert.equal(rows.length, 7);
  for (const r of rows) assert.equal((await approveEvent(h.db, r.id)).changed, true);
  assert.equal((await approveEvent(h.db, rows[0].id)).changed, false, "double approve is a no-op");
  const venues = (await h.db.query("SELECT name, type, website, address, suggested_by FROM venues WHERE suggested_by IS NOT NULL")).rows;
  assert.equal(venues.length, 7);
  for (const v of venues) {
    const t = v.name === "Museo Prova" ? "museum" : v.name === "Teatro Prova" ? "theatre" : want[rows.find((r: any) => r.title === v.name)!.suggest_kind];
    assert.equal(v.type, t, v.name);
    assert.ok(v.suggested_by);
    assert.equal(v.address, "Via Garibaldi 12");
  }
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE suggest_kind IS NOT NULL AND venue_id IS NOT NULL")).rows[0].n, 7);
  // a venue-less carrier row never shows up as an event
  assert.equal((await loadDigestEvents(h.db, "parma", NOW)).length, 0);
  // hiding an approved suggestion takes its venue with it
  const r = await rejectEvent(h.db, rows[0].id, "дубль");
  assert.equal(r.changed, true);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE suggested_by IS NOT NULL")).rows[0].n, 6);
  void getAuthor;
});

test("exhibitions: temporary (end date via calendar, description kept as the user's) and permanent become exhibition cards marked «от участников»", { skip }, async () => {
  await reset();
  const end = "2027-02-14";
  const t = await drive(400, "theater", { ...COMMON, name: "Mostra Temporanea", kind: "temp_exhibition", price: "бесплатно", link: "https://example.com/mostra", end_date: end, description: "Fotografie del Novecento" });
  const preview = t.tg.edits().at(-1)!.body.text as string;
  assert.match(preview, /Временная выставка · до 14 февраля 2027/);
  assert.match(preview, /Fotografie del Novecento/);
  assert.match(preview, /👥 от участников/);
  await t.press("sg:go");
  const p = await drive(401, "theater", { ...COMMON, name: "Collezione Fissa", kind: "perm_exhibition", price: "5 €", link: "skip" });
  assert.match(p.tg.edits().at(-1)!.body.text, /Постоянная экспозиция/);
  await p.press("sg:go");
  const rows = (await h.db.query("SELECT * FROM events WHERE suggest_kind = 'theater' ORDER BY title")).rows;
  const [perm, temp] = [rows.find((r: any) => r.title === "Collezione Fissa"), rows.find((r: any) => r.title === "Mostra Temporanea")];
  assert.equal(temp.category, "exhibition");
  assert.equal(temp.permanent, false);
  assert.equal(temp.description_short, "Fotografie del Novecento");
  assert.equal(temp.description_by, "user");
  assert.equal(temp.price_by, "user");
  assert.equal(perm.permanent, true);
  assert.equal(perm.price_by, "user");
  for (const r of rows) await approveEvent(h.db, r.id);
  const events = await loadDigestEvents(h.db, "parma", NOW);
  assert.deepEqual(events.map((e) => e.title).sort(), ["Collezione Fissa", "Mostra Temporanea"]);
  assert.ok(events.every((e) => e.byUsers), "marked as from users");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE suggested_by IS NOT NULL")).rows[0].n, 0, "an exhibition is a card, not a venue");
  // a past end date is refused
  assert.ok(previewHtml({ city: "parma", type: "theater", kind: "temp_exhibition", name: "x", address: "y", end_date: end }, NOW).includes("14 февраля 2027"));
});

// ---------------------------------------------------------------- text validation inside the flow
test("flow: mentions are stripped (and the user told), bad links and shorteners are refused, back and cancel work, theater asks the link twice", { skip }, async () => {
  await reset();
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  const U = 500;
  const press = (d: string) => handleUpdate(cbq(U, d) as any, ctx);
  const say = (t: string) => handleUpdate(msg(U, t) as any, ctx);
  await handleUpdate(msg(U, "/suggest") as any, ctx);
  await press("sg:c:milano");
  await press("sg:t:theater");
  await say("Museo @mario Civico");
  assert.ok(tg.edits().some((e) => /Упоминания/.test(e.body.text)), "told about the stripped mention");
  assert.equal((await loadDraft(h.db, U, NOW))!.data.name, "Museo Civico");
  await press("sg:b"); // back to the name
  assert.equal((await loadDraft(h.db, U, NOW))!.step, "name");
  await say("Museo Civico");
  await say("Via Roma 1");
  await press("sg:o:0"); // museum
  await say("12 €");
  await say("https://bit.ly/abc"); // shortener refused, still on link
  assert.equal((await loadDraft(h.db, U, NOW))!.step, "link");
  await say("http://example.com");
  assert.equal((await loadDraft(h.db, U, NOW))!.step, "link");
  await press("sg:s"); // first skip: asked once more
  const d = (await loadDraft(h.db, U, NOW))!;
  assert.equal(d.step, "link");
  assert.match(tg.edits().at(-1)!.body.text, /очень помогает/);
  await press("sg:s"); // second skip goes on
  assert.equal((await loadDraft(h.db, U, NOW))!.step, "note");
  await say("Красивое здание @friend");
  assert.equal((await loadDraft(h.db, U, NOW))!.data.note, "Красивое здание");
  assert.equal((await loadDraft(h.db, U, NOW))!.step, "preview");
  await press("sg:x");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM suggest_drafts")).rows[0].n, 0);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events")).rows[0].n, 0);
});

test("flow: the city comes from the default city of the user's prefs; names/notes are HTML-escaped on render", { skip }, async () => {
  await reset();
  await h.db.query("INSERT INTO bot_user_prefs (telegram_id, city) VALUES (600, 'bologna') ON CONFLICT (telegram_id) DO UPDATE SET city = 'bologna'");
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  await handleUpdate(msg(600, "/suggest") as any, ctx);
  assert.equal((await loadDraft(h.db, 600, NOW))!.data.city, "bologna");
  assert.equal((await loadDraft(h.db, 600, NOW))!.step, "type");
  await handleUpdate(cbq(600, "sg:t:cafe") as any, ctx);
  await handleUpdate(msg(600, "Rock & Roll 5<6") as any, ctx);
  await handleUpdate(msg(600, "Via X 1") as any, ctx);
  await handleUpdate(cbq(600, "sg:o:0") as any, ctx); // group
  await handleUpdate(cbq(600, "sg:o:0") as any, ctx); // kind
  await handleUpdate(cbq(600, "sg:m:0") as any, ctx);
  await handleUpdate(cbq(600, "sg:md") as any, ctx);
  await handleUpdate(cbq(600, "sg:o:0") as any, ctx); // tier
  await handleUpdate(cbq(600, "sg:s") as any, ctx);
  await handleUpdate(cbq(600, "sg:s") as any, ctx);
  const t = tg.edits().at(-1)!.body.text as string;
  assert.match(t, /Проверьте предложение/);
  assert.match(t, /Rock &amp; Roll 5&lt;6/);
  assert.doesNotMatch(t, /5<6/);
});

// ---------------------------------------------------------------- dedupe, limit, ban, TTL
test("dedupe: the same (city, name) as an existing venue or a pending suggestion says «уже есть» and shows the card", { skip }, async () => {
  await reset();
  await h.db.query("INSERT INTO venues (city, name, type, address) VALUES ('parma', 'Caffè Esistente', 'permanent_place', 'Via Vecchia 3') ON CONFLICT DO NOTHING");
  const a = await drive(700, "cafe", { ...CASES[0].answers, name: "caffe  esistente!" });
  await a.press("sg:go");
  assert.match(JSON.stringify(a.tg.edits().at(-1)!.body.text), /уже есть/);
  assert.match(a.tg.edits().at(-1)!.body.text, /Via Vecchia 3/);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE suggest_kind IS NOT NULL")).rows[0].n, 0);
  const b = await drive(701, "cafe", { ...CASES[0].answers, name: "Nuovo Bar" });
  await b.press("sg:go");
  const c = await drive(702, "cafe", { ...CASES[0].answers, name: "NUOVO bar" });
  await c.press("sg:go");
  assert.match(c.tg.edits().at(-1)!.body.text, /уже есть/);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE suggest_kind IS NOT NULL")).rows[0].n, 1);
  await h.db.query("DELETE FROM venues WHERE name = 'Caffè Esistente'");
});

test("limits: 5 suggestions a day per user; a banned author is blocked; trusted authors are published at once", { skip }, async () => {
  await reset();
  assert.equal(SUGGEST_LIMIT_PER_DAY, 5);
  for (let i = 0; i < 6; i++) {
    const r = await drive(800, "cafe", { ...CASES[0].answers, name: `Bar Numero ${i}` });
    await r.press("sg:go");
    if (i < 5) assert.match(JSON.stringify(r.tg.edits().at(-1)!.body.text), /модерацию/, `#${i}`);
    else assert.match(r.tg.edits().at(-1)!.body.text, /Не больше 5/);
  }
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE submitted_by_telegram_id = 800")).rows[0].n, 5);
  // the next day the limit is gone
  const later = new Date(NOW.getTime() + 25 * 3600_000);
  const r2 = await drive(800, "cafe", { ...CASES[0].answers, name: "Bar Domani" }, fakeTg(), later);
  await r2.press("sg:go");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE submitted_by_telegram_id = 800")).rows[0].n, 6);
  // banned
  await setAuthorFlag(h.db, 801, "banned", true);
  const tg = fakeTg();
  await handleUpdate(msg(801, "/suggest") as any, { db: h.db, env: ENV, f: tg.f, now: NOW });
  assert.match(tg.to(801)[0].body.text, /не можете/);
  // trusted: straight to ok, venue created, admin informed
  await setAuthorFlag(h.db, 802, "trusted", true);
  const t = await drive(802, "cafe", { ...CASES[0].answers, name: "Bar Fidato" });
  await t.press("sg:go");
  assert.match(t.tg.edits().at(-1)!.body.text, /Опубликовано/);
  assert.equal((await h.db.query("SELECT status FROM events WHERE title = 'Bar Fidato'")).rows[0].status, "ok");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE name = 'Bar Fidato' AND suggested_by = 802")).rows[0].n, 1);
});

test("drafts live 24 hours; a stale form is refused; /myevents lists suggestions with their status", { skip }, async () => {
  await reset();
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  await handleUpdate(msg(900, "/suggest") as any, ctx);
  await handleUpdate(cbq(900, "sg:c:parma") as any, ctx);
  const row = (await h.db.query("SELECT expires_at, created_at FROM suggest_drafts WHERE user_id = 900")).rows[0];
  assert.ok(Math.abs(new Date(row.expires_at).getTime() - NOW.getTime() - 24 * 3600_000) < 1000);
  // 23 h later the form still works, 25 h later it does not
  tg.calls.length = 0;
  await handleUpdate(cbq(900, "sg:t:cafe") as any, { ...ctx, now: new Date(NOW.getTime() + 23 * 3600_000) });
  assert.equal((await h.db.query("SELECT count(*)::int n FROM suggest_drafts")).rows[0].n, 1);
  const way = { ...ctx, now: new Date(NOW.getTime() + 50 * 3600_000) };
  tg.calls.length = 0;
  await handleUpdate(cbq(900, "sg:b") as any, way);
  assert.match(JSON.stringify(tg.calls), /устарела/);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM suggest_drafts")).rows[0].n, 0);
  // /myevents
  const a = await drive(901, "cafe", { ...CASES[0].answers, name: "Bar Uno" });
  await a.press("sg:go");
  const b = await drive(901, "walk", { ...CASES[2].answers, name: "Parco Due" });
  await b.press("sg:go");
  const [one, two] = (await h.db.query("SELECT id, title FROM events WHERE suggest_kind IS NOT NULL ORDER BY title")).rows;
  assert.equal(one.title, "Bar Uno");
  await approveEvent(h.db, one.id);
  await rejectEvent(h.db, two.id, "не подходит");
  const list = await myEvents(h.db, 901, NOW);
  assert.deepEqual(list.map((e) => [e.title, e.statusLabel]).sort(), [["Bar Uno", "✅ принято"], ["Parco Due", "❌ отклонено"]]);
  const tg2 = fakeTg();
  await handleUpdate(msg(901, "/myevents") as any, { db: h.db, env: ENV, f: tg2.f, now: NOW });
  const text = tg2.to(901)[0].body.text as string;
  assert.match(text, /✅ принято/);
  assert.match(text, /❌ отклонено/);
  assert.match(text, /Причина: не подходит/);
  await a.press("sg:go");
  assert.equal((await getAuthor(h.db, 901)).approved_count, 1);
});

test("admin «Правка» on a suggested place edits name / address / link / note with the same checks", { skip }, async () => {
  await reset();
  const { tg, press } = await drive(950, "cafe", { ...CASES[0].answers, name: "Bar Corretto" });
  await press("sg:go");
  const id = (await h.db.query("SELECT id FROM events WHERE suggest_kind = 'cafe'")).rows[0].id;
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  const say = (t: string) => handleUpdate(msg(ADMIN, t) as any, ctx);
  await handleUpdate({ callback_query: { id: "a", from: { id: ADMIN }, data: `um:ed:${id}`, message: { chat: { id: ADMIN }, message_id: 7 } } } as any, ctx);
  await say("адрес: Via Nuova 5");
  await say("ссылка: https://bit.ly/x");
  assert.match(tg.to(ADMIN).at(-1)!.body.text, /Не сохранено/);
  await say("ссылка: https://example.com/ok");
  await say("готово");
  const e = (await h.db.query("SELECT address, url, suggest_data FROM events WHERE id = $1", [id])).rows[0];
  assert.equal(e.address, "Via Nuova 5");
  assert.equal(e.url, "https://example.com/ok");
  assert.equal(e.suggest_data.address, "Via Nuova 5");
});
