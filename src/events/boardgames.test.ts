/* eslint-disable @typescript-eslint/no-explicit-any */
// Board-game places as venues: seed, cards, the «Где играть» screen, /venues boardgames, /addvenue boardgames, /suggest «Настолки», meetups unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { loadBgFiles, parseAddBg, seedAllBg, seedBg, validateBgFile, type BgData, type BgFile } from "./boardgames.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { approveEvent } from "./userEvents.ts";
import { nameMapUrl as bgMapUrl, placeCardHtml, placesView } from "../places/list.ts";
import type { Db } from "./db.ts";
import type { City } from "./types.ts";
const bgCardHtml = (p: { id: string; name: string; address: string | null; website: string | null; kind_detail: string | null; outside_city: boolean; suggested_by?: string | null }, city: City) => placeCardHtml({ suggested_by: null, ...p }, "board_games", {}, city);
const bgView = (db: Db, city: City, page: number) => placesView(db, city, "board_games", "pl", page);

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
  await h.db.query("CREATE TABLE activity_board_games (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)");
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });
const reset = () => h.db.query("DELETE FROM suggest_drafts; DELETE FROM events; DELETE FROM venues WHERE type IN ('boardgames', 'club'); DELETE FROM event_authors; DELETE FROM app_state; DELETE FROM bot_user_prefs; DELETE FROM meetups; DELETE FROM meetup_participants; DELETE FROM activity_board_games");

const DATA = new URL("../../data/", import.meta.url).pathname;
const file = (city: string): BgFile => JSON.parse(readFileSync(`${DATA}boardgames_${city}.json`, "utf8"));
const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const bgp = (name: string, over: Partial<BgData> = {}): BgData => ({ name, address: null, website: null, kind_detail: null, outside_city: false, ...over });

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
const toBg = async (b: ReturnType<typeof bot>, city: string) => { await b.say("/events"); await b.press(`f:c:${city}`); await b.press("f:d:today"); await b.press("f:t:board_games"); };

// ---------------------------------------------------------------- files (offline)
test("data/boardgames_<city>.json: valid, only the allowed fields, Parma 5 / Milano 5 / Bologna 4, no recurring nights", () => {
  const counts: Record<string, number> = {};
  for (const f of loadBgFiles(DATA)) {
    assert.deepEqual(validateBgFile(f), [], f.city);
    counts[f.city] = f.venues.length;
    for (const v of f.venues) assert.deepEqual(Object.keys(v).sort(), ["address", "kind_detail", "name", "outside_city", "website"]);
  }
  assert.deepEqual(counts, { bologna: 4, milano: 5, parma: 5 });
  const all = ["parma", "milano", "bologna"].flatMap((c) => file(c).venues);
  assert.equal(all.filter((v) => v.address === null).length, 5);
  assert.deepEqual(all.filter((v) => v.address === null).map((v) => v.name).sort(), ["Excalibur", "Kinotto Bar", "La Città del Gioco", "Moba Bar", "Pixel Pulse Hub"]);
  const out = all.filter((v) => v.outside_city);
  assert.deepEqual(out.map((v) => [v.name, v.address]), [["La Città del Gioco", null]]);
  assert.equal(file("milano").venues.find((v) => v.name === "La Città del Gioco")!.kind_detail, null, "no kind given, none invented");
  assert.deepEqual(file("parma").venues.map((v) => v.kind_detail), ["association", "library", "library", "shop", "shop"]);
  assert.ok(validateBgFile({ city: "parma", venues: [bgp("X", { kind_detail: "casino" })] }).length);
  assert.ok(validateBgFile({ city: "parma", venues: [bgp("X", { website: "http://x.it" })] }).length);
  assert.ok(validateBgFile({ city: "parma", venues: [{ ...bgp("X"), rating: 5, games: 300 } as any] }).length, "no third-party fields");
  assert.ok(validateBgFile({ city: "parma", venues: [bgp("Bar Uno"), bgp("bar  uno!")] }).length, "duplicate");
  assert.ok(validateBgFile({ city: "parma", venues: [{ name: "X", address: null, website: null, kind_detail: null } as any] }).length, "outside_city is required");
});

test("cards: no address -> no line; library/shop are tagged as not a place to play; outside_city tagged; map link from «<name>, <city>»", () => {
  const noAddr = bgCardHtml({ id: "1", name: "Moba Bar", address: null, website: null, kind_detail: "ludopub", outside_city: false }, "milano");
  assert.match(noAddr, /^🎲 <b>Moba Bar<\/b>\nлюдопаб\n🗺 <a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=Moba%20Bar%2C%20%D0%9C%D0%B8%D0%BB%D0%B0%D0%BD">Карта<\/a>$/);
  assert.doesNotMatch(noAddr, /null|None|undefined|📍|🔗|не место для игры/);
  assert.equal(bgMapUrl("Moba Bar", "milano"), "https://www.google.com/maps/search/?api=1&query=Moba%20Bar%2C%20%D0%9C%D0%B8%D0%BB%D0%B0%D0%BD");
  assert.match(bgCardHtml({ id: "1", name: "Biblioteca Malerba", address: "Via Mafalda di Savoia 15/A", website: null, kind_detail: "library", outside_city: false }, "parma"), /библиотека · не место для игры\n📍 Via Mafalda di Savoia 15\/A/);
  assert.match(bgCardHtml({ id: "1", name: "Pandemonio Parma", address: null, website: "https://p.example/", kind_detail: "shop", outside_city: false }, "parma"), /магазин · не место для игры\n🔗 <a href="https:\/\/p\.example\/">Сайт<\/a>/);
  assert.match(bgCardHtml({ id: "1", name: "La Città del Gioco", address: null, website: null, kind_detail: null, outside_city: true }, "milano"), /^🎲 <b>La Città del Gioco<\/b>\nза городом\n🗺/);
  assert.match(bgCardHtml({ id: "1", name: "A & B", address: "X <1>", website: null, kind_detail: "ludopub", outside_city: false, suggested_by: "5" }, "parma"), /A &amp; B[\s\S]*📍 X &lt;1&gt;[\s\S]*👥 от участников/);
});

// ---------------------------------------------------------------- seed
test("seed: per city, outside_city kept, idempotent, merges, never duplicates another type", { skip }, async () => {
  await reset();
  const r = await seedAllBg(h.db, DATA);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([c, x]) => [c, [x.total, x.created]])), { bologna: [4, 4], milano: [5, 5], parma: [5, 5] });
  assert.deepEqual((await h.db.query("SELECT name, city FROM venues WHERE type = 'boardgames' AND outside_city")).rows, [{ name: "La Città del Gioco", city: "milano" }]);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE type = 'boardgames' AND website IS NOT NULL")).rows[0].n, 0);
  const again = await seedAllBg(h.db, DATA);
  assert.deepEqual(Object.values(again).map((x) => [x.created, x.updated, x.unchanged]), [[0, 0, 4], [0, 0, 5], [0, 0, 5]], "second run changes nothing");
  await h.db.query("DELETE FROM venues WHERE type = 'boardgames' AND city = 'milano'");
  await h.db.query("INSERT INTO venues (city, name, type, website) VALUES ('milano', 'draft  milano', 'boardgames', 'https://old.example/')");
  const m = await seedBg(h.db, file("milano"));
  assert.deepEqual([m.created, m.updated], [4, 1]);
  assert.deepEqual((await h.db.query("SELECT address, website, kind_detail FROM venues WHERE lower(name) = 'draft  milano'")).rows[0], { address: "Viale Misurata 9", website: "https://old.example/", kind_detail: "ludopub" });
  await h.db.query("INSERT INTO venues (city, name, type, address) VALUES ('bologna', 'Kinotto Club', 'club', 'Via Z 9')");
  const o = await seedBg(h.db, { city: "bologna", venues: [bgp("Kinotto Club", { address: "Via Z 9", kind_detail: "ludopub" })] });
  assert.deepEqual([o.created, o.skipped.length], [0, 1]);
  await assert.rejects(seedBg(h.db, { city: "parma", venues: [bgp("Bad", { kind_detail: "casino" })] }), /invalid/);
});

// ---------------------------------------------------------------- bot
test("«Настолки»: meetups stay the default; [🎲 Где играть] lists the places (5 per page), libraries/shops last and tagged; back returns to the meetups", { skip }, async () => {
  await reset();
  await seedAllBg(h.db, DATA);
  const place = (await h.db.query("INSERT INTO activity_board_games (name) VALUES ('Tana') RETURNING id")).rows[0].id;
  const m = (await h.db.query("INSERT INTO meetups (activity_type, activity_id, title, scheduled_at, max_people) VALUES ('board_games', $1, NULL, $2, 6) RETURNING id", [place, romeLocal(2026, 12, 19, 21, 0)])).rows[0].id;
  await h.db.query("INSERT INTO meetup_participants VALUES ($1, 'joined')", [m]);
  const b = bot();
  await toBg(b, "parma");
  assert.match(b.text(), /Событий в афише нет, но есть встречи от участников/);
  assert.match(b.text(), /21:00 · <a href="https:\/\/t\.me\/cisprgobot\/go\?startapp=meetup_/);
  assert.equal(b.labels()[0], "🎲 Где играть · 5");
  assert.equal(b.data()[0], "f:g:pl");
  await b.press("f:g:pl");
  console.log("--- boardgames screen (Parma) ---\n" + b.text() + "\n" + b.labels().join(" | ") + "\n");
  assert.match(b.text(), /Где играть · Парма<\/b>/);
  assert.equal((b.text().match(/\n\n🎲 <b>/g) ?? []).length, 5);
  assert.ok(b.text().indexOf("La Tana dei Goblin") < b.text().indexOf("Biblioteca Malerba"), "play venues first, libraries and shops after");
  assert.equal((b.text().match(/не место для игры/g) ?? []).length, 4);
  assert.ok(!b.data().includes("f:p"), "5 places: one page");
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  await b.press("f:g:b");
  assert.match(b.text(), /встречи от участников/);
  // Milan: the outside place is last among the venues
  const c = bot(2);
  await toBg(c, "milano");
  await c.press("f:g:pl");
  assert.ok(c.text().indexOf("Excalibur") < c.text().indexOf("La Città del Gioco"));
  assert.match(c.text(), /La Città del Gioco<\/b>\nза городом/);
  // 7 places: two pages
  await seedBg(h.db, { city: "milano", venues: [bgp("Uno"), bgp("Due")] });
  await c.press("f:g:b"); await c.press("f:g:pl");
  assert.match(c.text(), /1\/2/);
  assert.ok(c.data().includes("f:p"));
  await c.press("f:p");
  assert.match(c.text(), /2\/2/);
  // no places / other types: the old answer, no button
  await h.db.query("DELETE FROM venues WHERE type = 'boardgames' AND city = 'bologna'");
  const d = bot(3);
  await toBg(d, "bologna");
  assert.ok(!d.labels().includes("🎲 Где играть"));
  assert.equal(await bgView(h.db, "bologna", 0), null);
  const e = bot(4);
  await e.say("/events"); await e.press("f:c:parma"); await e.press("f:d:today"); await e.press("f:t:cafe");
  assert.ok(!e.labels().includes("🎲 Где играть"));
});

// ---------------------------------------------------------------- admin and /suggest
test("admin: /venues boardgames <city>; /addvenue … | boardgames:<kind> | outside; strangers get nothing", { skip }, async () => {
  await reset();
  await seedAllBg(h.db, DATA);
  const b = bot(777);
  await b.say("/venues boardgames milano");
  const t = b.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n");
  assert.match(t, /Настолки · milano: 5/);
  assert.match(t, /людопаб: 3 · магазин: 1/);
  assert.match(t, /тип не указан: 1/);
  assert.match(t, /Tardis Pub Birreria Ludoteca/);
  await b.say("/addvenue Ludo Fuori | Via Roma 1, Rho | https://ludo.example/ | boardgames:ludoteca | outside | milano");
  assert.match(b.text(), /Добавлено: Ludo Fuori \(milano, настолки\)/);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, outside_city, website FROM venues WHERE name = 'Ludo Fuori'")).rows[0], { type: "boardgames", kind_detail: "ludoteca", outside_city: true, website: "https://ludo.example/" });
  await b.say("/addvenue Ludo Fuori | Via Roma 1, Rho | - | boardgames | outside | milano");
  assert.match(b.text(), /Уже есть, без изменений/);
  await b.say("/addvenue Zzz | - | http://x | boardgames | | milano");
  assert.match(b.text(), /Не сохранено/);
  assert.equal(parseAddBg("/addvenue Bebop | - | - | disco"), null);
  const s = bot(5);
  await s.say("/venues boardgames milano");
  assert.equal(s.calls.filter((c) => /Настолки · milano/.test(c.body?.text ?? "")).length, 0);
});

test("/suggest «Настолки»: fields unchanged; the approved place is a venue of type boardgames with its kind, listed with the «от участников» mark", { skip }, async () => {
  await reset();
  const b = bot(900);
  await b.say("/suggest"); await b.press("sg:c:parma"); await b.press("sg:t:board_games");
  await b.say("Dadi e Pedine"); await b.say("Via Dado 3");
  assert.deepEqual(b.labels().slice(0, 3), ["бар", "клуб", "магазин"]);
  await b.press("sg:o:0"); // bar
  await b.press("sg:s"); // price
  await b.press("sg:o:1"); // own library: yes
  await b.press("sg:s"); await b.press("sg:s"); // link, note
  assert.match(b.text(), /Проверьте предложение/);
  await b.press("sg:go");
  const id = (await h.db.query("SELECT id FROM events WHERE suggest_kind = 'board_games'")).rows[0].id;
  await approveEvent(h.db, id);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, address FROM venues WHERE name = 'Dadi e Pedine'")).rows[0], { type: "boardgames", kind_detail: "ludopub", address: "Via Dado 3" });
  const v = await bgView(h.db, "parma", 0);
  assert.match(v!.messages[0], /Dadi e Pedine<\/b>\nлюдопаб\n📍 Via Dado 3[\s\S]*👥 от участников/);
});

test("a private meetup is not announced in the bot; a cancelled one neither; an open one is", { skip }, async () => {
  await reset();
  await seedAllBg(h.db, DATA);
  const place = (await h.db.query("INSERT INTO activity_board_games (name) VALUES ('Tana') RETURNING id")).rows[0].id;
  const at = romeLocal(2026, 12, 19, 21, 0);
  const ins = async (title: string, extra: string) => {
    const m = (await h.db.query(`INSERT INTO meetups (activity_type, activity_id, title, scheduled_at, max_people${extra ? ", is_private, status" : ""}) VALUES ('board_games', $1, $2, $3, 6${extra}) RETURNING id`, [place, title, at])).rows[0].id;
    await h.db.query("INSERT INTO meetup_participants VALUES ($1, 'joined')", [m]);
  };
  await ins("Открытая партия", "");
  await ins("Закрытая партия", ", true, 'open'");
  await ins("Отменённая партия", ", false, 'cancelled'");
  const b = bot();
  await toBg(b, "parma");
  assert.match(b.text(), /Открытая партия/);
  assert.ok(!/Закрытая партия|Отменённая партия/.test(b.text()));
});
