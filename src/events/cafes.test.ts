/* eslint-disable @typescript-eslint/no-explicit-any */
// Cafés: the seed (validation, merge, idempotency), groups, the bot's group screen and pagination, /suggest landing in a group, /venues cafes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { loadCafeFiles, seedAllCafes, seedCafes, validateCafeFile, type CafeData, type CafeFile } from "./cafes.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { approveEvent } from "./userEvents.ts";
import { GROUPS, GROUP_THRESHOLD, PAGE_SIZE, countGroups, groupOf, groupsFor } from "../places/groups.ts";
import { placeCardHtml, placesView } from "../places/list.ts";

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
const reset = () => h.db.query("DELETE FROM suggest_drafts; DELETE FROM events; DELETE FROM venues WHERE type IN ('cafe', 'club'); DELETE FROM event_authors; DELETE FROM app_state; DELETE FROM bot_user_prefs; DELETE FROM meetups; DELETE FROM meetup_participants; DELETE FROM activity_cafe");

const FILE: CafeFile = JSON.parse(readFileSync(new URL("../../data/cafes_parma.json", import.meta.url), "utf8"));
const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const cafe = (name: string, kind: string, over: Partial<CafeData> = {}): CafeData => ({ name, address: null, website: null, kind_detail: kind, format: [], price_tier: null, source_note: "test", ...over });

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
    calls, f,
    text: () => [...calls].reverse().find((x) => x.method === "sendMessage" || x.method === "editMessageText")!.body.text as string,
    data: (): string[] => (last()?.body.reply_markup.inline_keyboard.flat() ?? []).map((b: any) => b.callback_data as string).filter(Boolean),
    labels: () => (last()?.body.reply_markup.inline_keyboard.flat() ?? []).map((b: any) => b.text as string),
    say: (t: string) => handleUpdate({ message: { chat: { id: userId, type: "private" }, from: { id: userId }, text: t } } as any, ctx(clock())),
    press: (d: string) => handleUpdate({ callback_query: { id: "cb", from: { id: userId }, data: d, message: { chat: { id: userId }, message_id: carrier() } } } as any, ctx(clock())),
  };
}
// «Кафе» lands on the usual answer; the places are one extra button
const toCafes = async (b: ReturnType<typeof bot>) => { await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:today"); await b.press("f:t:cafe"); };
const toPlaces = async (b: ReturnType<typeof bot>) => { await toCafes(b); await b.press("f:g:pl"); };

// ---------------------------------------------------------------- the data file and groups (offline)
test("data/cafes_parma.json is valid: 30 venues, kinds and formats known, nothing invented", () => {
  assert.deepEqual(validateCafeFile(FILE), []);
  assert.equal(FILE.venues.length, 30);
  assert.ok(FILE.venues.every((v) => v.price_tier === null && v.source_note === "web research 2026-12-19"));
  assert.deepEqual(Object.keys(FILE.venues[0]).sort(), ["address", "format", "kind_detail", "name", "price_tier", "source_note", "website"]);
  assert.ok(validateCafeFile({ city: "parma", venues: [cafe("X", "sushi")] }).length, "unknown kind refused");
  assert.ok(validateCafeFile({ city: "parma", venues: [cafe("X", "pub", { price_tier: 2 })] }).length, "price_tier is never filled");
  assert.ok(validateCafeFile({ city: "parma", venues: [cafe("X", "pub", { website: "javascript:x" })] }).length);
  assert.ok(validateCafeFile({ city: "parma", venues: [cafe("Bar Uno", "pub"), cafe("bar  uno!", "pub")] }).length, "duplicate in the file");
});

test("groups: derived from kind_detail; unknown or null goes to «Другое», shown only when it has places; counts for the file", () => {
  assert.equal(groupOf("cafe", "wine_bar").key, "bars");
  assert.equal(groupOf("cafe", "pizzeria").key, "food", "pizzeria is a kind of the restaurants group");
  assert.ok(!GROUPS.cafe!.some((g) => g.key === "pizza"));
  assert.equal(groupOf("cafe", "bakery").key, "coffee");
  assert.equal(groupOf("cafe", null).key, "other");
  assert.equal(groupOf("cafe", "sushi").label, "Другое");
  assert.deepEqual(countGroups("cafe", ["coffee", "pub"]).map((c) => c.group.key), ["coffee", "bars"], "empty groups and «Другое» are hidden");
  assert.deepEqual(countGroups("cafe", ["coffee", "zzz", null]).map((c) => [c.group.key, c.count]), [["coffee", 1], ["other", 2]]);
  const all = new Set(FILE.venues.map((v) => v.kind_detail));
  for (const k of all) assert.notEqual(groupOf("cafe", k).key, "other", k);
  const counts = Object.fromEntries(countGroups("cafe", FILE.venues.map((v) => v.kind_detail)).map((c) => [c.group.key, c.count]));
  assert.deepEqual(counts, { coffee: 13, bars: 7, food: 10 });
  // clubs: groups are always on now (the club list is a places list like the others)
  assert.ok(GROUPS.club!.map((g) => g.key).join() === "disco,live,arci,techno");
  assert.equal(groupsFor("club", {}).length, 4);
  assert.equal(groupsFor("cafe", {}).length, 3);
});

// ---------------------------------------------------------------- the seed
test("seed: creates rows without inventing anything, merges, is idempotent, and does not duplicate a club", { skip }, async () => {
  await reset();
  await h.db.query("INSERT INTO venues (city, name, type, address, kind_detail) VALUES ('parma', 'Bread Parma', 'club', 'Via X 1', 'disco')");
  await h.db.query("INSERT INTO venues (city, name, type, address, website, kind_detail) VALUES ('parma', 'Enoteca Tabarro', 'cafe', NULL, NULL, NULL)");
  const file: CafeFile = { city: "parma", venues: [...FILE.venues, cafe("bread  parma", "pub")] };
  const a = await seedCafes(h.db, file);
  assert.equal(a.total, 31);
  assert.equal(a.created, 29);
  assert.equal(a.updated, 1, "Enoteca Tabarro merged into the existing row");
  assert.deepEqual(a.skipped.map((s) => s.existing), ["Bread Parma"]);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE name ILIKE 'bread%'")).rows[0].n, 1, "no second Bread Parma");
  assert.equal((await h.db.query("SELECT type FROM venues WHERE name = 'Bread Parma'")).rows[0].type, "club");
  const t = (await h.db.query("SELECT * FROM venues WHERE name = 'Enoteca Tabarro'")).rows[0];
  assert.equal(t.website, "http://www.tabarro.net/");
  assert.equal(t.kind_detail, "wine_bar");
  assert.deepEqual(t.format, ["aperitivo"]);
  assert.equal(t.price_tier, null);
  assert.equal(t.source_note, "web research 2026-12-19");
  const b = await seedCafes(h.db, file);
  assert.deepEqual([b.created, b.updated, b.unchanged], [0, 0, 30], "second run changes nothing");
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE type = 'cafe'")).rows[0].n, 30);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE type = 'cafe' AND address IS NULL")).rows[0].n, 6);
});

test("cards: a missing address or website is not printed (no «None», no empty line)", () => {
  const html = placeCardHtml({ id: "1", name: "Stralvè", address: null, website: null, kind_detail: "coffee", format: ["coffee"], suggested_by: null }, "cafe");
  assert.equal(html, "☕ <b>Stralvè</b>\nкофейня — кофе и напитки · кофе");
  assert.doesNotMatch(html, /null|None|undefined|📍/);
  const full = placeCardHtml({ id: "1", name: "A & B", address: "Via X 1", website: "http://a.it/", kind_detail: "pub", format: [], suggested_by: "5" }, "cafe");
  assert.match(full, /🍷 <b>A &amp; B<\/b>\nпаб — пиво и закуски\n📍 Via X 1\nhttp:\/\/a.it\/\n👥 от участников/);
});

// ---------------------------------------------------------------- the bot
test("bot: more than 8 places -> group screen with counts and [Все]; a group lists 5 per page with «Показать ещё» and a way back", { skip }, async () => {
  await reset();
  await seedCafes(h.db, FILE);
  const b = bot();
  await toPlaces(b);
  const t = b.text();
  console.log("--- group screen ---\n" + t + "\n" + b.labels().join(" | ") + "\n");
  assert.match(t, /Кафе и бары · Парма/);
  assert.match(t, /Мест: 30/);
  assert.deepEqual(b.labels().slice(0, 5), ["☕ Кофе и завтраки · 13", "🍷 Аперитив и бары · 7", "🍝 Рестораны и траттории · 10", "Все · 30", "‹ К встречам"]);
  assert.deepEqual(b.data().slice(0, 5), ["f:g:coffee", "f:g:bars", "f:g:food", "f:g:all", "f:g:b"]);
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  const edits = b.calls.filter((c) => c.method === "editMessageText").length;
  await b.press("f:g:coffee");
  assert.equal(b.calls.filter((c) => c.method === "editMessageText").length, edits + 1, "one edited message");
  assert.match(b.text(), /Кофе и завтраки \(1\/3\)/);
  assert.equal((b.text().match(/<b>/g) ?? []).length, 1 + PAGE_SIZE); // title + 5 cards
  assert.ok(b.data().includes("f:p") && b.data().includes("f:g:gb") && b.data().includes("f:g:b"));
  assert.match(b.text(), /Anceschi|Bombé|Brunch|Busky|Cocconi/);
  await b.press("f:p"); // page 2 comes as a new message, 5 more
  assert.match(b.text(), /\(2\/3\)/);
  await b.press("f:p");
  assert.match(b.text(), /\(3\/3\)/);
  assert.equal((b.text().match(/<b>/g) ?? []).length, 1 + 3, "last page: 13 = 5 + 5 + 3 cards");
  assert.ok(!b.data().includes("f:p"), "no «Показать ещё» on the last page");
  await b.press("f:g:gb"); // back to the groups
  assert.match(b.text(), /Мест: 30/);
  await b.press("f:g:all");
  assert.match(b.text(), /\(1\/6\)/);
  await b.press("f:g:food");
  assert.match(b.text(), /Рестораны и траттории \(1\/2\)/);
  await b.press("f:p");
  assert.match(b.text(), /\(2\/2\)/);
  assert.equal((b.text().match(/<b>/g) ?? []).length, 1 + 5, "10 = 5 + 5");
  assert.match(b.text(), /Oven Parma|Osteria|Ristorante/);
});

test("bot: 8 places or fewer skip the group step; no places at all falls back to the old answer", { skip }, async () => {
  await reset();
  await seedCafes(h.db, { city: "parma", venues: FILE.venues.slice(0, GROUP_THRESHOLD) });
  const b = bot();
  await toPlaces(b);
  assert.doesNotMatch(b.text(), /Что ищем\?/);
  assert.equal((b.text().match(/<b>/g) ?? []).length, 1 + PAGE_SIZE);
  assert.ok(b.data().includes("f:p"));
  assert.deepEqual(b.data().filter((d) => d.startsWith("f:g:")), ["f:g:b"], "no group buttons, only the way back to the meetups");
  await seedCafes(h.db, { city: "parma", venues: FILE.venues.slice(0, GROUP_THRESHOLD + 1) });
  const v = await placesView(h.db, "parma", "cafe", "pl", 0);
  assert.equal(v!.step, "groups", "9 places: groups");
  await h.db.query("DELETE FROM venues WHERE type = 'cafe'");
  assert.equal(await placesView(h.db, "parma", "cafe", "pl", 0), null);
  const b2 = bot(2);
  await toCafes(b2);
  assert.match(b2.text(), /событий в базе нет/);
});

test("bot: a place with an unknown kind_detail is listed under «Другое»; the group is cleared when the type changes", { skip }, async () => {
  await reset();
  await seedCafes(h.db, FILE);
  await h.db.query("UPDATE venues SET kind_detail = NULL WHERE name IN ('Cortex Bistrot', 'Busky')");
  const b = bot();
  await toPlaces(b);
  assert.ok(b.labels().includes("📍 Другое · 2"));
  await b.press("f:g:other");
  assert.match(b.text(), /Busky/);
  assert.match(b.text(), /Cortex Bistrot/);
  assert.doesNotMatch(b.text(), /Anceschi/);
  await b.press("f:b:t");
  await b.press("f:t:cafe");
  assert.doesNotMatch(b.text(), /Мест: 30/, "back on the usual answer");
  assert.equal(b.data()[0], "f:g:coffee");
  await b.press("f:g:pl");
  assert.match(b.text(), /Мест: 30/, "the group screen again");
});

// ---------------------------------------------------------------- /suggest and /venues cafes
test("/suggest Кафе: group, then the kind among the group's options, then format; the approved place is in that group", { skip }, async () => {
  await reset();
  const b = bot(300);
  await b.say("/suggest");
  await b.press("sg:c:parma");
  await b.press("sg:t:cafe");
  await b.say("Bar Nuovo");
  await b.say("Via Verdi 3");
  assert.deepEqual(b.labels().slice(0, 3), ["☕ Кофе и завтраки", "🍷 Аперитив и бары", "🍝 Рестораны и траттории"]);
  assert.ok(!b.labels().includes("🍕 Пицца"));
  await b.press("sg:o:1"); // bars
  assert.deepEqual(b.labels().slice(0, 4), ["винный бар", "коктейль-бар", "паб", "аперитив-бар"], "kinds of that group only");
  for (const d of b.data()) assert.ok(Buffer.byteLength(d as string) < 64, d);
  await b.press("sg:b"); // back to the group, choose another
  await b.press("sg:o:2"); // restaurants: pizzeria is one of its kinds
  assert.deepEqual(b.labels().slice(0, 3), ["траттория", "ресторан", "пиццерия"]);
  await b.press("sg:b");
  await b.press("sg:o:1");
  await b.press("sg:o:2"); // pub
  await b.press("sg:m:4"); await b.press("sg:md"); // aperitivo
  await b.press("sg:o:1"); // tier €€
  await b.press("sg:s"); await b.press("sg:s");
  assert.match(b.text(), /паб/);
  assert.match(b.text(), /Формат: аперитив/);
  // changing the group from the preview drops a kind that no longer fits and asks for it again
  await b.press("sg:ed"); await b.press("sg:e:group"); await b.press("sg:o:0"); // coffee
  assert.match(b.text(), /Какой именно\?/);
  await b.press("sg:o:3"); // brunch
  assert.match(b.text(), /Проверьте предложение/);
  await b.press("sg:go");
  const id = (await h.db.query("SELECT id FROM events WHERE suggest_kind = 'cafe'")).rows[0].id;
  await approveEvent(h.db, id);
  const v = (await h.db.query("SELECT type, kind_detail, format, suggested_by FROM venues WHERE name = 'Bar Nuovo'")).rows[0];
  assert.equal(v.type, "cafe");
  assert.equal(v.kind_detail, "brunch");
  assert.deepEqual(v.format, ["aperitivo"]);
  assert.ok(v.suggested_by);
  assert.equal(groupOf("cafe", v.kind_detail).key, "coffee");
  const view = await placesView(h.db, "parma", "cafe", "g:all", 0);
  assert.match(view!.messages[0], /Bar Nuovo/);
  assert.match(view!.messages[0], /👥 от участников/);
});

test("admin /venues cafes parma: counts per group and the places with no group", { skip }, async () => {
  await reset();
  await seedCafes(h.db, FILE);
  await h.db.query("UPDATE venues SET kind_detail = NULL WHERE name = 'Cortex Bistrot'");
  const b = bot(777);
  await b.say("/venues cafes parma");
  const t = b.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n");
  assert.match(t, /Кафе и бары · parma: 30/);
  assert.match(t, /☕ Кофе и завтраки: 13/);
  assert.match(t, /🍷 Аперитив и бары: 7/);
  assert.match(t, /🍝 Рестораны и траттории: 9/);
  assert.doesNotMatch(t, /Пицца/);
  assert.match(t, /📍 Другое: 1/);
  assert.match(t, /Без раздела \(1\): Cortex Bistrot/);
  const stranger = bot(5);
  await stranger.say("/venues cafes parma");
  assert.equal(stranger.calls.filter((c) => /Кафе и бары · parma/.test(c.body?.text ?? "")).length, 0);
});

// ---------------------------------------------------------------- «Готовые встречи»
async function meetup() {
  const place = (await h.db.query("INSERT INTO activity_cafe (name) VALUES ('кафе Pascucci') RETURNING id")).rows[0].id;
  const m = (await h.db.query("INSERT INTO meetups (activity_type, activity_id, title, scheduled_at, max_people) VALUES ('cafe', $1, NULL, $2, 4) RETURNING id", [place, romeLocal(2026, 12, 19, 18, 30)])).rows[0].id;
  await h.db.query("INSERT INTO meetup_participants VALUES ($1, 'joined')", [m]);
}
const MEET = /Событий в афише нет, но есть встречи от участников[\s\S]*18:30 · <a href="https:\/\/t\.me\/cisprgobot\/go\?startapp=meetup_[\s\S]*Место встречи: кафе Pascucci · 1 из 4/;

test("«Готовые встречи» stay the default answer; the places are one extra button, and back returns to the meetups", { skip }, async () => {
  await reset();
  await meetup();
  await seedCafes(h.db, FILE);
  const b = bot();
  await toCafes(b);
  assert.match(b.text(), MEET, "the default answer is the meetups");
  assert.equal(b.labels()[0], "☕ Кофе и завтраки · 13", "the groups are right under the answer, no extra step");
  assert.equal(b.data()[0], "f:g:coffee");
  await b.press("f:g:pl");
  assert.match(b.text(), /Мест: 30/, "the group screen");
  assert.ok(b.data().includes("f:g:b"), "a way back to the meetups");
  await b.press("f:g:b");
  assert.match(b.text(), MEET);
  assert.equal(b.data()[0], "f:g:coffee");
  // 8 places or fewer: the direct list, same way back
  await h.db.query("DELETE FROM venues WHERE type = 'cafe'");
  await seedCafes(h.db, { city: "parma", venues: FILE.venues.slice(0, 6) });
  const c = bot(2);
  await toPlaces(c);
  assert.doesNotMatch(c.text(), /Что ищем\?/);
  for (const d of c.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  await c.press("f:g:b");
  assert.match(c.text(), MEET);
  // no places at all: exactly the old behavior, no places button
  await h.db.query("DELETE FROM venues WHERE type = 'cafe'");
  const d = bot(3);
  await toCafes(d);
  assert.match(d.text(), MEET);
  assert.ok(!d.data().includes("f:g:pl"));
});

test("the places button is in every city that has places, not only Parma", { skip }, async () => {
  await reset();
  await seedCafes(h.db, { city: "parma", venues: FILE.venues });
  await h.db.query("INSERT INTO venues (city, name, type, kind_detail) VALUES ('milano', 'Caffè A', 'cafe', 'coffee')");
  const b = bot();
  await b.say("/events"); await b.press("f:c:milano"); await b.press("f:d:today"); await b.press("f:t:cafe");
  assert.doesNotMatch(b.text(), /Caffè A/, "the usual answer first");
  assert.equal(b.data()[0], "f:g:pl");
  await b.press("f:g:pl");
  assert.match(b.text(), /Caffè A/);
});

// ---------------------------------------------------------------- Milan
const DATA = new URL("../../data/", import.meta.url).pathname;
const MILANO: CafeFile = JSON.parse(readFileSync(new URL("../../data/cafes_milano.json", import.meta.url), "utf8"));
const toMilan = async (b: ReturnType<typeof bot>) => { await b.say("/events"); await b.press("f:c:milano"); await b.press("f:d:today"); await b.press("f:t:cafe"); await b.press("f:g:pl"); };

test("data/cafes_milano.json: 43 valid venues, nothing invented, one row per branch with its own address", () => {
  assert.deepEqual(validateCafeFile(MILANO), []);
  assert.equal(MILANO.city, "milano");
  assert.equal(MILANO.venues.length, 43);
  assert.ok(MILANO.venues.every((v) => v.price_tier === null && v.source_note === "web research 2026-12-19"));
  assert.equal(MILANO.venues.find((v) => v.name === "Nik's & Co")!.website, "https://www.niksandco.it/milano/");
  assert.equal(MILANO.venues.filter((v) => v.address === null).length, 11);
  const cafezal = MILANO.venues.filter((v) => v.name.startsWith("Cafezal"));
  assert.equal(cafezal.length, 3);
  assert.equal(new Set(cafezal.map((v) => v.address)).size, 3, "the three Cafezal branches are three rows");
  const counts = Object.fromEntries(countGroups("cafe", MILANO.venues.map((v) => v.kind_detail)).map((c) => [c.group.key, c.count]));
  assert.deepEqual(counts, { coffee: 17, bars: 11, food: 15 }, "pizzerias are in the food group");
});

test("per-city loading: every data/cafes_<city>.json is found, validated first, and seeded into its own city", { skip }, async () => {
  await reset();
  assert.deepEqual(loadCafeFiles(DATA).map((f) => f.city), ["bologna", "milano", "parma"]);
  const r = await seedAllCafes(h.db, DATA);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([c, x]) => [c, [x.total, x.created]])), { bologna: [25, 25], milano: [43, 43], parma: [30, 30] });
  const per = (await h.db.query("SELECT city, count(*)::int n FROM venues WHERE type = 'cafe' GROUP BY city ORDER BY city")).rows;
  assert.deepEqual(per.map((x: any) => [x.city, x.n]), [["bologna", 25], ["milano", 43], ["parma", 30]]);
  const again = await seedAllCafes(h.db, DATA);
  assert.deepEqual(Object.values(again).map((x) => [x.created, x.updated, x.unchanged]), [[0, 0, 25], [0, 0, 43], [0, 0, 30]], "idempotent");
  // the same name in another city is a different venue; Parma is untouched by the Milan file
  await h.db.query("INSERT INTO venues (city, name, type, address, kind_detail) VALUES ('parma', 'Berberè', 'cafe', 'Via Parma 1', 'pizzeria')");
  const third = await seedAllCafes(h.db, DATA);
  assert.equal(third.milano.unchanged, 43);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE name = 'Berberè'")).rows[0].n, 2);
  // merge with an existing Milan row
  await h.db.query("DELETE FROM venues WHERE type = 'cafe' AND city = 'milano'");
  await h.db.query("INSERT INTO venues (city, name, type, address, kind_detail) VALUES ('milano', 'bar basso', 'cafe', NULL, NULL)");
  const merged = await seedAllCafes(h.db, DATA);
  assert.deepEqual([merged.milano.created, merged.milano.updated], [42, 1]);
  assert.equal((await h.db.query("SELECT address FROM venues WHERE city = 'milano' AND lower(name) = 'bar basso'")).rows[0].address, "Via Plinio 39");
  // one invalid file blocks the whole run: nothing is written
  await reset();
  await assert.rejects(seedAllCafes(h.db, new URL("./fixtures-cafes-bad/", import.meta.url).pathname), /ENOENT|invalid/);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE type = 'cafe'")).rows[0].n, 0);
});

test("a second branch with the same name and another address is reported, never silently merged", { skip }, async () => {
  await reset();
  const r = await seedCafes(h.db, { city: "milano", venues: [cafe("Berberè", "pizzeria", { address: "Via Sebenico 21" }), cafe("Berberè", "pizzeria", { address: "Via Altra 5" })] });
  assert.deepEqual([r.created, r.skipped.length], [1, 1]);
  assert.match(r.skipped[0].reason, /other address/);
});

test("Milan in the bot: the same group screen as Parma (counts, pizzeria in food), pagination, no meetups button; null-address cards", { skip }, async () => {
  await reset();
  await seedAllCafes(h.db, DATA);
  const b = bot();
  await toMilan(b);
  console.log("--- milan group screen ---\n" + b.text() + "\n" + b.labels().join(" | ") + "\n");
  assert.match(b.text(), /Кафе и бары · Милан/);
  assert.match(b.text(), /Мест: 43/);
  assert.deepEqual(b.labels().slice(0, 4), ["☕ Кофе и завтраки · 17", "🍷 Аперитив и бары · 11", "🍝 Рестораны и траттории · 15", "Все · 43"]);
  assert.ok(b.data().includes("f:g:b"), "the way back to the usual answer");
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  await b.press("f:g:food");
  assert.match(b.text(), /\(1\/3\)/);
  await b.press("f:p"); await b.press("f:p");
  assert.match(b.text(), /\(3\/3\)/);
  assert.equal((b.text().match(/<b>/g) ?? []).length, 1 + 5, "15 = 5 + 5 + 5");
  const dry = placeCardHtml({ id: "1", name: "Dry Milano", address: null, website: null, kind_detail: "pizzeria", format: ["lunch", "dinner"], suggested_by: null }, "cafe");
  assert.equal(dry, "🍝 <b>Dry Milano</b>\nпиццерия — пицца · обед, ужин");
  await b.press("f:g:gb");
  await b.press("f:g:coffee");
  assert.match(b.text(), /Bar Affori|Bugan Coffee|Caffè Pascucci|Cafezal/);
  assert.doesNotMatch(b.text(), /null|None|undefined/);
  // Parma stays as it was
  const p = bot(2);
  await toPlaces(p);
  assert.match(p.text(), /Мест: 30/);
});

test("admin /venues cafes milano: counts per group and the places with no group", { skip }, async () => {
  await reset();
  await seedAllCafes(h.db, DATA);
  await h.db.query("UPDATE venues SET kind_detail = NULL WHERE name = 'Rita'");
  const b = bot(777);
  await b.say("/venues cafes milano");
  const t = b.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n");
  assert.match(t, /Кафе и бары · milano: 43/);
  assert.match(t, /☕ Кофе и завтраки: 17/);
  assert.match(t, /🍷 Аперитив и бары: 10/);
  assert.match(t, /🍝 Рестораны и траттории: 15/);
  assert.match(t, /📍 Другое: 1/);
  assert.match(t, /Без раздела \(1\): Rita/);
});
