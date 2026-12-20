/* eslint-disable @typescript-eslint/no-explicit-any */
// Walking places (and churches) as venues: seed, cards, the «Места для прогулок» screen, groups, /venues walks, /addvenue walk, /suggest «Прогулка».
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { loadWalkFiles, parseAddWalk, seedAllWalks, seedWalks, validateWalkFile, type WalkData, type WalkFile } from "./walks.ts";
import type { Db } from "./db.ts";
import type { City } from "./types.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { approveEvent } from "./userEvents.ts";
import { GROUPS, countGroups, groupOf } from "../places/groups.ts";
import { nameMapUrl as walkMapUrl, placeCardHtml, placesView } from "../places/list.ts";
const walkCardHtml = (w: { id: string; name: string; kind_detail: string | null; start_point: string | null; free: boolean | null; suggested_by?: string | null }, city: City) => placeCardHtml({ address: null, website: null, suggested_by: null, ...w }, "walk", {}, city);
const walksView = (db: Db, city: City, state: string, page: number) => placesView(db, city, "walk", state === "walk" ? "pl" : state, page);

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
  await h.db.query("CREATE TABLE activity_walk (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)");
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });
const reset = () => h.db.query("DELETE FROM suggest_drafts; DELETE FROM events; DELETE FROM venues WHERE type IN ('walk', 'club'); DELETE FROM event_authors; DELETE FROM app_state; DELETE FROM bot_user_prefs; DELETE FROM meetups; DELETE FROM meetup_participants; DELETE FROM activity_walk");

const DATA = new URL("../../data/", import.meta.url).pathname;
const file = (city: string): WalkFile => JSON.parse(readFileSync(`${DATA}walks_${city}.json`, "utf8"));
const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const walk = (name: string, over: Partial<WalkData> = {}): WalkData => ({ name, kind_detail: "park", start_point: null, ...over });
const isChurch = (v: WalkData) => v.kind_detail === "church";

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
const toWalk = async (b: ReturnType<typeof bot>, city: string) => { await b.say("/events"); await b.press(`f:c:${city}`); await b.press("f:d:today"); await b.press("f:t:walk"); };

// ---------------------------------------------------------------- files (offline)
test("data/walks_<city>.json: valid; only name/kind_detail/start_point; walks vs churches per city; no distances or durations in names", () => {
  const per: Record<string, [number, number]> = {};
  for (const f of loadWalkFiles(DATA)) {
    assert.deepEqual(validateWalkFile(f), [], f.city);
    per[f.city] = [f.venues.filter((v) => !isChurch(v)).length, f.venues.filter(isChurch).length];
    for (const v of f.venues) {
      assert.deepEqual(Object.keys(v).sort(), ["kind_detail", "name", "start_point"]);
      assert.doesNotMatch(v.name, /\d+\s*(km|min|m\b)/i);
    }
  }
  assert.deepEqual(per, { bologna: [10, 12], milano: [10, 11], parma: [5, 5] });
  const withoutStart = (city: string, church: boolean) => file(city).venues.filter((v) => isChurch(v) === church && v.start_point === null).length;
  assert.deepEqual([withoutStart("parma", false), withoutStart("milano", false), withoutStart("bologna", false)], [2, 6, 5], "walks without a start point");
  assert.deepEqual([withoutStart("parma", true), withoutStart("milano", true), withoutStart("bologna", true)], [1, 4, 2], "churches without an address");
  assert.equal(file("parma").venues.find((v) => v.name === "Parco Ducale")!.start_point, null);
  assert.equal(file("parma").venues.find((v) => v.name.startsWith("Lungoparma"))!.start_point, "Parco Ducale");
  assert.equal(file("bologna").venues.find((v) => v.name.startsWith("Santuario"))!.start_point, "Colle della Guardia");
  assert.equal(file("milano").venues.find((v) => v.name === "Navigli")!.kind_detail, "canal");
  assert.ok(validateWalkFile({ city: "parma", venues: [walk("X", { kind_detail: "mall" })] }).length);
  assert.ok(validateWalkFile({ city: "parma", venues: [{ ...walk("X"), rating: 5 } as any] }).length, "no third-party fields");
  assert.ok(validateWalkFile({ city: "parma", venues: [walk("Parco Uno"), walk("parco  uno!")] }).length, "duplicate");
});

test("groups: ⛪ Церкви exists; counts per city (walks by kind, churches)", () => {
  assert.ok(GROUPS.walk!.some((g) => g.key === "churches" && g.emoji === "⛪" && g.kindDetails.join() === "church"));
  assert.equal(groupOf("walk", "church").key, "churches");
  assert.equal(groupOf("walk", "viewpoint").key, "spots");
  assert.equal(groupOf("walk", null).key, "other");
  const counts = (city: string) => Object.fromEntries(countGroups("walk", file(city).venues.map((v) => v.kind_detail)).map((c) => [c.group.key, c.count]));
  assert.deepEqual(counts("parma"), { parks: 2, routes: 3, churches: 5 });
  assert.deepEqual(counts("milano"), { parks: 8, spots: 2, churches: 11 });
  assert.deepEqual(counts("bologna"), { parks: 6, routes: 1, spots: 3, churches: 12 });
});

test("cards: no start point -> no line; «бесплатно» only when free is true (churches: unknown, nothing said); map link from «<name>, <city>»", () => {
  const park = walkCardHtml({ id: "1", name: "Parco Ducale", kind_detail: "park", start_point: null, free: true }, "parma");
  assert.match(park, /^🌳 <b>Parco Ducale<\/b>\nпарк\nбесплатно\n🗺 <a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=Parco%20Ducale%2C%20%D0%9F%D0%B0%D1%80%D0%BC%D0%B0">Карта<\/a>$/);
  assert.doesNotMatch(park, /Старт|null|None|undefined/);
  assert.equal(walkMapUrl("Parco Ducale", "parma"), "https://www.google.com/maps/search/?api=1&query=Parco%20Ducale%2C%20%D0%9F%D0%B0%D1%80%D0%BC%D0%B0");
  const route = walkCardHtml({ id: "1", name: "Navigli", kind_detail: "canal", start_point: "Ripa di Porta Ticinese", free: true }, "milano");
  assert.match(route, /Старт: Ripa di Porta Ticinese\nбесплатно/);
  const church = walkCardHtml({ id: "1", name: "Duomo di Milano", kind_detail: "church", start_point: "Piazza del Duomo", free: null }, "milano");
  assert.match(church, /^⛪ <b>Duomo di Milano<\/b>\nцерковь\n📍 Piazza del Duomo\n🗺/);
  assert.doesNotMatch(church, /бесплатно|Старт/);
  const noAddr = walkCardHtml({ id: "1", name: "San Simpliciano", kind_detail: "church", start_point: null, free: null }, "milano");
  assert.doesNotMatch(noAddr, /бесплатно|📍|null/);
  assert.match(walkCardHtml({ id: "1", name: "A & B", kind_detail: "park", start_point: "X <y>", free: true, suggested_by: "5" }, "parma"), /<b>A &amp; B<\/b>[\s\S]*Старт: X &lt;y&gt;[\s\S]*👥 от участников/);
});

// ---------------------------------------------------------------- seed
test("seed: per city, free = true for walks and NULL for churches, idempotent, merges, never duplicates another type", { skip }, async () => {
  await reset();
  const r = await seedAllWalks(h.db, DATA);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([c, x]) => [c, [x.total, x.created]])), { bologna: [22, 22], milano: [21, 21], parma: [10, 10] });
  const rows = (await h.db.query("SELECT city, kind_detail = 'church' AS ch, count(*)::int n, count(*) FILTER (WHERE free IS TRUE)::int t, count(*) FILTER (WHERE free IS NULL)::int u, count(*) FILTER (WHERE address IS NOT NULL OR website IS NOT NULL)::int extra FROM venues WHERE type = 'walk' GROUP BY 1, 2 ORDER BY 1, 2")).rows;
  for (const x of rows) {
    if (x.ch) assert.deepEqual([x.t, x.u], [0, x.n], `${x.city}: churches are free = NULL`);
    else assert.deepEqual([x.t, x.u], [x.n, 0], `${x.city}: walks are free = true`);
    assert.equal(x.extra, 0, "nothing else stored");
  }
  const again = await seedAllWalks(h.db, DATA);
  assert.deepEqual(Object.values(again).map((x) => [x.created, x.updated, x.unchanged]), [[0, 0, 22], [0, 0, 21], [0, 0, 10]]);
  await h.db.query("DELETE FROM venues WHERE city = 'parma' AND type = 'walk'");
  await h.db.query("INSERT INTO venues (city, name, type) VALUES ('parma', 'parco  ducale', 'walk')");
  const m = await seedWalks(h.db, file("parma"));
  assert.deepEqual([m.created, m.updated, m.unchanged], [9, 1, 0]);
  assert.deepEqual((await h.db.query("SELECT kind_detail, free FROM venues WHERE lower(name) LIKE 'parco  ducale'")).rows[0], { kind_detail: "park", free: true });
  await h.db.query("INSERT INTO venues (city, name, type) VALUES ('bologna', 'Parco Segreto', 'club')");
  const o = await seedWalks(h.db, { city: "bologna", venues: [walk("Parco Segreto")] });
  assert.deepEqual([o.created, o.skipped.length], [0, 1]);
  await assert.rejects(seedWalks(h.db, { city: "parma", venues: [walk("Bad", { kind_detail: "mall" })] }), /invalid/);
});

// ---------------------------------------------------------------- bot
test("«Прогулка»: meetups stay the default; [🌳 Места для прогулок] opens the group screen (Parma has churches, so groups even with 10 places), then a group, 5 per page", { skip }, async () => {
  await reset();
  await seedAllWalks(h.db, DATA);
  const place = (await h.db.query("INSERT INTO activity_walk (name) VALUES ('Parco Ducale') RETURNING id")).rows[0].id;
  const m = (await h.db.query("INSERT INTO meetups (activity_type, activity_id, title, scheduled_at, max_people) VALUES ('walk', $1, NULL, $2, 4) RETURNING id", [place, romeLocal(2026, 12, 19, 17, 0)])).rows[0].id;
  await h.db.query("INSERT INTO meetup_participants VALUES ($1, 'joined')", [m]);
  const b = bot();
  await toWalk(b, "parma");
  assert.match(b.text(), /Событий в афише нет, но есть встречи от участников/, "the meetups answer is still the default");
  assert.match(b.text(), /17:00 · <a href="https:\/\/t\.me\/cisprgobot\/go\?startapp=meetup_/);
  assert.deepEqual(b.labels().slice(0, 4), ["🌳 Парки и сады · 2", "🚶 Маршруты · 3", "⛪ Церкви · 5", "Все · 10"], "the groups are right under the answer, no extra step");
  assert.equal(b.data()[0], "f:g:parks");
  await b.press("f:g:pl");
  console.log("--- walks group screen (Parma) ---\n" + b.text() + "\n" + b.labels().join(" | ") + "\n");
  assert.match(b.text(), /Места для прогулок · Парма/);
  assert.match(b.text(), /Мест: 10/);
  assert.deepEqual(b.labels().slice(0, 4), ["🌳 Парки и сады · 2", "🚶 Маршруты · 3", "⛪ Церкви · 5", "Все · 10"]);
  assert.deepEqual(b.data().slice(0, 4), ["f:g:parks", "f:g:routes", "f:g:churches", "f:g:all"]);
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  await b.press("f:g:churches");
  assert.match(b.text(), /⛪ Церкви/);
  assert.equal((b.text().match(/\n\n⛪ <b>/g) ?? []).length, 5);
  assert.doesNotMatch(b.text(), /бесплатно/, "churches: free is unknown");
  assert.match(b.text(), /Duomo — Cattedrale di Santa Maria Assunta<\/b>\nцерковь\n📍 Piazza Duomo/);
  assert.ok(b.data().includes("f:g:gb"));
  await b.press("f:g:gb");
  assert.match(b.text(), /Мест: 10/);
  await b.press("f:g:parks");
  assert.match(b.text(), /Parco Ducale/);
  assert.match(b.text(), /бесплатно/);
  await b.press("f:g:gb"); await b.press("f:g:all");
  assert.match(b.text(), /\(1\/2\)/);
  await b.press("f:p");
  assert.match(b.text(), /\(2\/2\)/);
  assert.ok(!b.data().includes("f:p"));
  await b.press("f:g:gb"); await b.press("f:g:b"); // back to the usual answer
  assert.match(b.text(), /встречи от участников/);
});

test("Milan: 21 places in 4 groups; a city without churches and 8 places or fewer skips the group screen; the meetup flow of other types is untouched", { skip }, async () => {
  await reset();
  await seedAllWalks(h.db, DATA);
  const b = bot();
  await toWalk(b, "milano");
  await b.press("f:g:pl");
  assert.match(b.text(), /Мест: 21/);
  assert.deepEqual(b.labels().slice(0, 4), ["🌳 Парки и сады · 8", "🌄 Каналы, площади, виды · 2", "⛪ Церкви · 11", "Все · 21"]);
  await b.press("f:g:spots");
  assert.match(b.text(), /Navigli[\s\S]*Старт: Ripa di Porta Ticinese|Monte Stella/);
  // few places, no church: straight to the list
  await h.db.query("DELETE FROM venues WHERE type = 'walk' AND city = 'bologna'");
  await seedWalks(h.db, { city: "bologna", venues: [walk("Giardini Margherita"), walk("Portico di San Luca", { kind_detail: "route", start_point: "Porta Saragozza" })] });
  const c = bot(2);
  await toWalk(c, "bologna");
  await c.press("f:g:pl");
  assert.doesNotMatch(c.text(), /Что ищем/);
  assert.match(c.text(), /Giardini Margherita/);
  assert.ok(c.labels().includes("‹ К афише"));
  assert.ok(c.data().includes("f:g:b"));
  // a church among them: the group screen even with 3 places
  await seedWalks(h.db, { city: "bologna", venues: [walk("San Petronio", { kind_detail: "church", start_point: "Piazza Maggiore" })] });
  const v = await walksView(h.db, "bologna", "pl", 0);
  assert.equal(v!.step, "groups");
  // other types and other cities: no button
  const d = bot(3);
  await d.say("/events"); await d.press("f:c:milano"); await d.press("f:d:today"); await d.press("f:t:sport");
  assert.ok(!d.labels().includes("🌳 Места для прогулок"));
  await h.db.query("DELETE FROM venues WHERE type = 'walk'");
  const e = bot(4);
  await toWalk(e, "milano");
  assert.ok(!e.labels().includes("🌳 Места для прогулок"), "no places: the old answer exactly");
});

// ---------------------------------------------------------------- admin and /suggest
test("admin: /venues walks <city> shows counts per group and cards; /addvenue … | walk:<kind> adds one", { skip }, async () => {
  await reset();
  await seedAllWalks(h.db, DATA);
  const b = bot(777);
  await b.say("/venues walks milano");
  const t = b.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n");
  assert.match(t, /Прогулки · milano: 21/);
  assert.match(t, /🌳 Парки и сады: 8/);
  assert.match(t, /⛪ Церкви: 11/);
  assert.match(t, /Без стартовой точки: 10/);
  await b.say("/addvenue Parco Nord | Via Test | - | walk:park | | milano");
  assert.match(b.text(), /Добавлено: Parco Nord \(milano, прогулка\)/);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, start_point, free FROM venues WHERE name = 'Parco Nord'")).rows[0], { type: "walk", kind_detail: "park", start_point: "Via Test", free: true });
  await b.say("/addvenue Parco Nord | Via Test | - | walk:park | | milano");
  assert.match(b.text(), /Уже есть, без изменений/);
  await b.say("/addvenue Zzz | - | - | walk:mall | | milano");
  assert.match(b.text(), /Не сохранено/);
  assert.equal(parseAddWalk("/addvenue Bebop | - | - | disco"), null);
});

test("/suggest «Прогулка»: fields unchanged; the approved place is a venue of type walk with its start point, free, in the right group", { skip }, async () => {
  await reset();
  const b = bot(900);
  await b.say("/suggest"); await b.press("sg:c:parma"); await b.press("sg:t:walk");
  await b.say("Argine Nord"); await b.say("Via Argine 1");
  await b.press("sg:o:1"); // embankment
  await b.say("Ponte Nord"); // start
  await b.press("sg:o:1"); // duration
  await b.press("sg:s"); await b.press("sg:s"); // map link, note
  assert.match(b.text(), /Проверьте предложение/);
  await b.press("sg:go");
  const id = (await h.db.query("SELECT id FROM events WHERE suggest_kind = 'walk'")).rows[0].id;
  await approveEvent(h.db, id);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, start_point, free FROM venues WHERE name = 'Argine Nord'")).rows[0], { type: "walk", kind_detail: "canal", start_point: "Ponte Nord", free: true });
  const v = await walksView(h.db, "parma", "pl", 0);
  assert.match(v!.messages[0], /Argine Nord[\s\S]*Старт: Ponte Nord[\s\S]*бесплатно[\s\S]*👥 от участников/);
});
