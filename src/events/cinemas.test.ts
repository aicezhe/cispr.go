/* eslint-disable @typescript-eslint/no-explicit-any */
// Cinemas as venues: seed (validation, per city, merge, idempotency), cards, the «Кинотеатры» screen in the bot, /venues cinemas, /addvenue, /suggest «Кино».
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import type { Db } from "./db.ts";
import type { City } from "./types.ts";
import { loadCinemaFiles, parseAddCinema, seedAllCinemas, seedCinemas, validateCinemaFile, type CinemaData, type CinemaFile } from "./cinemas.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { approveEvent } from "./userEvents.ts";
import { placeCardHtml, placesView } from "../places/list.ts";
const cinemaCardHtml = (c: { id: string; name: string; address: string | null; website: string | null; kind_detail: string | null; suggested_by?: string | null }, city: City) => placeCardHtml({ suggested_by: null, ...c }, "cinema", {}, city);
const cinemasView = (db: Db, city: City, page: number) => placesView(db, city, "cinema", "pl", page);

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
  await h.db.query("CREATE TABLE activity_cafe (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)");
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });
const reset = () => h.db.query("DELETE FROM suggest_drafts; DELETE FROM events; DELETE FROM venues WHERE type IN ('cinema', 'club'); DELETE FROM event_authors; DELETE FROM app_state; DELETE FROM bot_user_prefs; DELETE FROM meetups; DELETE FROM meetup_participants; DELETE FROM activity_cafe");

const DATA = new URL("../../data/", import.meta.url).pathname;
const file = (city: string): CinemaFile => JSON.parse(readFileSync(`${DATA}cinemas_${city}.json`, "utf8"));
const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const cin = (name: string, over: Partial<CinemaData> = {}): CinemaData => ({ name, address: null, website: null, kind_detail: null, ...over });

function bot(userId = 1) {
  const calls: { method: string; body: any; ret?: number }[] = [];
  let next = 100;
  const f = (async (url: string, init: any) => {
    const method = String(url).split("/").pop()!;
    const body = JSON.parse(init.body);
    const ret = method === "sendMessage" ? next++ : undefined;
    calls.push({ method, body, ret });
    return new Response(JSON.stringify({ ok: true, result: { message_id: ret ?? body.message_id } }));
  }) as unknown as typeof fetch;
  let tick = 0;
  const clock = () => new Date(NOW.getTime() + 20_000 * tick++);
  const last = () => [...calls].reverse().find((x) => (x.method === "sendMessage" || x.method === "editMessageText") && x.body.reply_markup);
  const carrier = () => { const c = last(); return c ? (c.method === "sendMessage" ? c.ret! : c.body.message_id) : null; };
  const ctx = (now: Date) => ({ db: h.db, env: ENV, f, now });
  return {
    calls,
    text: () => [...calls].reverse().find((x) => x.method === "sendMessage" || x.method === "editMessageText")!.body.text as string,
    data: (): string[] => (last()?.body.reply_markup.inline_keyboard.flat() ?? []).map((b: any) => b.callback_data as string).filter(Boolean),
    labels: () => (last()?.body.reply_markup.inline_keyboard.flat() ?? []).map((b: any) => b.text as string),
    say: (t: string) => handleUpdate({ message: { chat: { id: userId, type: "private" }, from: { id: userId }, text: t } } as any, ctx(clock())),
    press: (d: string) => handleUpdate({ callback_query: { id: "cb", from: { id: userId }, data: d, message: { chat: { id: userId }, message_id: carrier() } } } as any, ctx(clock())),
  };
}
const toType = async (b: ReturnType<typeof bot>, city: string, type: string) => { await b.say("/events"); await b.press(`f:c:${city}`); await b.press("f:d:today"); await b.press(`f:t:${type}`); };

// ---------------------------------------------------------------- files (offline)
test("data/cinemas_<city>.json: valid, only name/address/website/kind_detail, counts Parma 4 / Milano 14 / Bologna 12", () => {
  const counts: Record<string, number> = {};
  for (const f of loadCinemaFiles(DATA)) {
    assert.deepEqual(validateCinemaFile(f), [], f.city);
    counts[f.city] = f.venues.length;
    for (const v of f.venues) assert.deepEqual(Object.keys(v).sort(), ["address", "kind_detail", "name", "website"]);
  }
  assert.deepEqual(counts, { bologna: 12, milano: 14, parma: 4 });
  assert.equal(file("parma").venues.find((v) => v.name === "Astra d'essai")!.address, "Piazzale Volta", "no house number invented");
  assert.equal(file("bologna").venues.find((v) => v.name === "Jolly")!.kind_detail, null, "no kind given, none invented");
  assert.deepEqual(file("bologna").venues.filter((v) => v.kind_detail === "cineteca").map((v) => v.name), ["Cinema Lumière", "Sala Cervi", "Cinema Modernissimo"]);
  assert.equal(file("milano").venues.filter((v) => v.address === null).length + file("parma").venues.filter((v) => v.address === null).length + file("bologna").venues.filter((v) => v.address === null).length, 0);
  assert.ok(validateCinemaFile({ city: "parma", venues: [cin("X", { kind_detail: "imax" })] }).length, "unknown kind");
  assert.ok(validateCinemaFile({ city: "parma", venues: [cin("X", { website: "http://x.it" })] }).length, "https only");
  assert.ok(validateCinemaFile({ city: "parma", venues: [{ ...cin("X"), rating: 5 } as any] }).length, "no third-party fields");
  assert.ok(validateCinemaFile({ city: "parma", venues: [cin("Cinema Uno"), cin("cinema  uno!")] }).length, "duplicate in a file");
  assert.ok(validateCinemaFile({ city: "roma" as any, venues: [] }).length);
});

test("cards: a missing address or website is not printed; a map link is always built from the venue's own data", () => {
  const html = cinemaCardHtml({ id: "1", name: "Arlecchino", address: null, website: null, kind_detail: "arthouse" }, "milano");
  assert.match(html, /^🎬 <b>Arlecchino<\/b>\nарт-хаус\n🗺 <a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=Arlecchino%2C%20%D0%9C%D0%B8%D0%BB%D0%B0%D0%BD">Карта<\/a>$/);
  assert.doesNotMatch(html, /null|None|undefined|📍|🔗/);
  const full = cinemaCardHtml({ id: "1", name: "A & B", address: "Via X 1", website: "https://a.it/", kind_detail: "multiplex", suggested_by: "5" }, "parma");
  assert.match(full, /🎬 <b>A &amp; B<\/b>\nмультиплекс\n📍 Via X 1\n🔗 <a href="https:\/\/a\.it\/">Сайт<\/a>\n🗺 <a href=.*Карта<\/a>\n👥 от участников/);
  assert.equal(cinemaCardHtml({ id: "1", name: "Jolly", address: "Via Marconi 14", website: null, kind_detail: null }, "bologna").split("\n")[1], "📍 Via Marconi 14", "no kind line when unknown");
});

// ---------------------------------------------------------------- seed
test("seed: every city file loads into its city; idempotent; merges an existing row; never duplicates a venue of another type", { skip }, async () => {
  await reset();
  const r = await seedAllCinemas(h.db, DATA);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([c, x]) => [c, [x.total, x.created]])), { bologna: [12, 12], milano: [14, 14], parma: [4, 4] });
  assert.deepEqual((await h.db.query("SELECT city, count(*)::int n FROM venues WHERE type = 'cinema' GROUP BY city ORDER BY city")).rows.map((x: any) => [x.city, x.n]), [["bologna", 12], ["milano", 14], ["parma", 4]]);
  const again = await seedAllCinemas(h.db, DATA);
  assert.deepEqual(Object.values(again).map((x) => [x.created, x.updated, x.unchanged]), [[0, 0, 12], [0, 0, 14], [0, 0, 4]], "second run changes nothing");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE name = 'Arlecchino'")).rows[0].n, 2, "same name in two cities = two venues");
  // merge into a hand-made row
  await h.db.query("DELETE FROM venues WHERE city = 'parma' AND type = 'cinema'");
  await h.db.query("INSERT INTO venues (city, name, type, website) VALUES ('parma', 'the space  parma campus', 'cinema', 'https://old.example/')");
  const m = await seedCinemas(h.db, file("parma"));
  assert.deepEqual([m.created, m.updated], [3, 1]);
  const row = (await h.db.query("SELECT address, website, kind_detail FROM venues WHERE city = 'parma' AND lower(name) LIKE '%campus'")).rows[0];
  assert.deepEqual(row, { address: "Largo Sergio Leone 7/A", website: "https://old.example/", kind_detail: "multiplex" }, "the file fills what is missing, a null never erases the website");
  // a club with the same name is not duplicated
  await h.db.query("INSERT INTO venues (city, name, type, address) VALUES ('bologna', 'Odeon Club', 'club', 'Via Z 9')");
  const o = await seedCinemas(h.db, { city: "bologna", venues: [cin("Odeon Club", { address: "Via Z 9", kind_detail: "arthouse" })] });
  assert.deepEqual([o.created, o.skipped.length], [0, 1]);
  // one invalid file blocks the whole run
  await assert.rejects(seedCinemas(h.db, { city: "parma", venues: [cin("Bad", { kind_detail: "imax" })] }), /invalid/);
});

// ---------------------------------------------------------------- bot
test("«Кино»: the usual answer stays the default and gets a [🎬 Кинотеатры] button; the list is cards with a map link, 5 per page; back returns to the answer", { skip }, async () => {
  await reset();
  await seedAllCinemas(h.db, DATA);
  const b = bot();
  await toType(b, "milano", "cinema");
  assert.match(b.text(), /События|событий|Кино/);
  assert.doesNotMatch(b.text(), /Anteo/, "the default answer is not the cinema list");
  assert.equal(b.labels()[0], "🎬 Кинотеатры · 14");
  assert.equal(b.data()[0], "f:g:pl");
  await b.press("f:g:pl");
  console.log("--- cinemas screen ---\n" + b.text() + "\n" + b.labels().join(" | ") + "\n");
  assert.match(b.text(), /Кинотеатры · Милан<\/b> \(1\/3\)/);
  assert.equal((b.text().match(/\n\n🎬 <b>/g) ?? []).length, 5);
  assert.match(b.text(), /Anteo CityLife|Anteo Palazzo|Arlecchino/);
  assert.match(b.text(), /Карта<\/a>/);
  assert.ok(b.data().includes("f:p") && b.data().includes("f:g:b"));
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  await b.press("f:p"); await b.press("f:p");
  assert.match(b.text(), /3\/3/);
  assert.equal((b.text().match(/\n\n🎬 <b>/g) ?? []).length, 4, "14 = 5 + 5 + 4");
  assert.ok(!b.data().includes("f:p"));
  await b.press("f:g:b");
  assert.doesNotMatch(b.text(), /Anteo/);
  assert.equal(b.labels()[0], "🎬 Кинотеатры · 14");
  // a city without cinemas, and the other types: no button, nothing changes
  await h.db.query("DELETE FROM venues WHERE city = 'bologna'");
  const c = bot(2);
  await toType(c, "bologna", "cinema");
  assert.ok(!c.labels().includes("🎬 Кинотеатры"));
  const d = bot(3);
  await toType(d, "milano", "sport");
  assert.ok(!d.labels().includes("🎬 Кинотеатры"));
  assert.equal(await cinemasView(h.db, "bologna", 0), null);
});

test("meetups («Кафе») are unchanged by the cinema list", { skip }, async () => {
  await reset();
  await seedAllCinemas(h.db, DATA);
  const place = (await h.db.query("INSERT INTO activity_cafe (name) VALUES ('кафе Pascucci') RETURNING id")).rows[0].id;
  const m = (await h.db.query("INSERT INTO meetups (activity_type, activity_id, title, scheduled_at, max_people) VALUES ('cafe', $1, NULL, $2, 4) RETURNING id", [place, romeLocal(2026, 12, 19, 18, 30)])).rows[0].id;
  await h.db.query("INSERT INTO meetup_participants VALUES ($1, 'joined')", [m]);
  const b = bot();
  await toType(b, "parma", "cafe");
  assert.match(b.text(), /Событий в афише нет, но есть встречи от участников/);
  assert.match(b.text(), /18:30 · <a href="https:\/\/t\.me\/cisprgobot\/go\?startapp=meetup_/);
  assert.ok(!b.labels().includes("🎬 Кинотеатры"));
});

// ---------------------------------------------------------------- admin
test("admin: /venues cinemas <city> lists cards; /addvenue … | cinema:<kind> adds or merges one; strangers get nothing", { skip }, async () => {
  await reset();
  await seedAllCinemas(h.db, DATA);
  const b = bot(777);
  await b.say("/venues cinemas bologna");
  const t = b.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n");
  assert.match(t, /Кинотеатры · bologna: 12/);
  assert.match(t, /синематека: 3/);
  assert.match(t, /Cinema Modernissimo/);
  assert.match(t, /тип не указан: 1/);
  await b.say("/addvenue Cinema Nuovo | Via Roma 1 | https://nuovo.example/ | cinema:arthouse | | milano");
  assert.match(b.text(), /Добавлено: Cinema Nuovo \(milano, кинотеатр\)/);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, website FROM venues WHERE name = 'Cinema Nuovo'")).rows[0], { type: "cinema", kind_detail: "arthouse", website: "https://nuovo.example/" });
  await b.say("/addvenue Cinema Nuovo | Via Roma 1 | - | cinema | | milano");
  assert.match(b.text(), /Уже есть, без изменений/);
  await b.say("/addvenue Bad | - | http://x | cinema | | milano");
  assert.match(b.text(), /Не сохранено/);
  assert.equal(parseAddCinema("/addvenue Bebop | - | - | disco"), null, "club syntax goes to the club parser");
  const s = bot(5);
  await s.say("/venues cinemas milano");
  assert.equal(s.calls.filter((c) => /Кинотеатры · milano/.test(c.body?.text ?? "")).length, 0);
});

// ---------------------------------------------------------------- /suggest «Кино»
test("/suggest Кино: an optional cinema picked by name from the city's cinemas; a wrong name is refused; the approved place is a cinema venue", { skip }, async () => {
  await reset();
  await seedAllCinemas(h.db, DATA);
  const run = async (user: number, cinemaName: string | null, placeName: string) => {
    const b = bot(user);
    await b.say("/suggest"); await b.press("sg:c:milano"); await b.press("sg:t:cinema");
    await b.say(placeName); await b.say("Via Test 1");
    await b.press("sg:o:1"); // open air
    await b.press("sg:o:3"); // format open air
    assert.match(b.text(), /Показ в кинотеатре из списка бота\?/);
    if (cinemaName) await b.say(cinemaName); else await b.press("sg:s");
    await b.press("sg:s"); await b.press("sg:s"); // price, link
    await b.press("sg:s"); // note
    return b;
  };
  const ok = await run(900, "BELTRADE", "Arena Estiva");
  assert.match(ok.text(), /Кинотеатр: BELTRADE/, "the preview shows what was typed; it is stored under the canonical name");
  await ok.press("sg:go");
  const id = (await h.db.query("SELECT id FROM events WHERE suggest_kind = 'cinema'")).rows[0].id;
  assert.equal((await h.db.query("SELECT suggest_data->>'cinema' c FROM events WHERE id = $1", [id])).rows[0].c, "Beltrade");
  await approveEvent(h.db, id);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, suggested_by FROM venues WHERE name = 'Arena Estiva'")).rows[0].type, "cinema");
  const bad = await run(901, "Cinema Inesistente", "Arena Due");
  await bad.press("sg:go");
  assert.match(bad.text(), /не найден в списке города/);
  assert.match(bad.text(), /Показ в кинотеатре из списка бота\?/, "back at the refused field");
  await bad.press("sg:s"); // skip it: the preview again, then it can be sent
  assert.match(bad.text(), /Проверьте предложение/);
  assert.doesNotMatch(bad.text(), /Кинотеатр:/);
  await bad.press("sg:x");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE title = 'Arena Due'")).rows[0].n, 0, "nothing stored");
  const none = await run(902, null, "Arena Tre");
  assert.doesNotMatch(none.text(), /Кинотеатр:/);
  await none.press("sg:go");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM events WHERE title = 'Arena Tre'")).rows[0].n, 1);
  // the cinemas list now shows the approved suggestion with the mark
  const v = await cinemasView(h.db, "milano", 0);
  assert.match(v!.messages[0], /Arena Estiva/);
  assert.match(v!.messages[0], /👥 от участников/);
});
