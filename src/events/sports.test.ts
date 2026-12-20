/* eslint-disable @typescript-eslint/no-explicit-any */
// Sports sections and clubs as venues: seed (validation, per city, idempotency), cards, groups and pagination, /venues sport, /addvenue sport, /suggest «Спорт», meetups unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { SUGGEST_SPORT_TO_KIND, SPORT_KINDS, loadSportFiles, parseAddSport, seedAllSports, seedSports, validateSportFile, type SportData, type SportFile } from "./sports.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { approveEvent } from "./userEvents.ts";
import { nameMapUrl, placeCardHtml, placesView } from "../places/list.ts";
import { GROUPS, PAGE_SIZE, countGroups, groupOf } from "../places/groups.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
  await h.db.query("CREATE TABLE activity_sport (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)");
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });
const reset = () => h.db.query("DELETE FROM suggest_drafts; DELETE FROM events; DELETE FROM venues WHERE type IN ('sport', 'club'); DELETE FROM event_authors; DELETE FROM app_state; DELETE FROM bot_user_prefs; DELETE FROM meetups; DELETE FROM meetup_participants; DELETE FROM activity_sport");

const DATA = new URL("../../data/", import.meta.url).pathname;
const file = (city: string): SportFile => JSON.parse(readFileSync(`${DATA}sports_${city}.json`, "utf8"));
const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const sp = (name: string, over: Partial<SportData> = {}): SportData => ({ name, address: null, website: null, kind_detail: null, outside_city: false, source_note: "test", ...over });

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
const toSport = async (b: ReturnType<typeof bot>, city: string) => { await b.say("/events"); await b.press(`f:c:${city}`); await b.press("f:d:today"); await b.press("f:t:sport"); };
const card = (p: Partial<SportData> & { name: string; suggested_by?: string | null; members_only?: boolean }, city: "parma" | "milano" | "bologna" = "parma") => placeCardHtml({ id: "1", address: null, website: null, kind_detail: null, suggested_by: null, outside_city: false, ...p }, "sport", {}, city);

// ---------------------------------------------------------------- files (offline)
const count = (city: string, f: (v: SportData) => boolean = () => true) => file(city).venues.filter(f).length;
test("data/sports_<city>.json: valid, only the allowed fields, Parma 13 / Milano 33 / Bologna 21, no events", () => {
  const counts: Record<string, number> = {};
  for (const f of loadSportFiles(DATA)) {
    assert.deepEqual(validateSportFile(f), [], f.city);
    counts[f.city] = f.venues.length;
    for (const v of f.venues) assert.deepEqual(Object.keys(v).sort(), v.members_only ? ["address", "kind_detail", "members_only", "name", "outside_city", "source_note", "website"] : ["address", "kind_detail", "name", "outside_city", "source_note", "website"]);
  }
  assert.deepEqual(counts, { bologna: 21, milano: 33, parma: 13 });
  const kinds = (city: string) => Object.fromEntries(Object.entries(file(city).venues.reduce<Record<string, number>>((m, v) => ((m[v.kind_detail!] = (m[v.kind_detail!] ?? 0) + 1), m), {})).sort());
  console.log("kinds:", JSON.stringify({ parma: kinds("parma"), milano: kinds("milano"), bologna: kinds("bologna") }));
  assert.deepEqual(kinds("parma"), { bowling: 1, climbing: 1, dance: 2, martial_arts: 3, swimming: 1, tennis: 2, university_cus: 1, yoga_pilates: 2 });
  assert.deepEqual(kinds("milano"), { billiards: 2, climbing: 4, dance: 5, martial_arts: 4, padel: 1, run_club: 4, swimming: 6, team: 1, tennis: 2, university_cus: 2, yoga_pilates: 2 });
  assert.deepEqual(kinds("bologna"), { bowling: 2, climbing: 3, dance: 1, facility: 1, martial_arts: 3, run_club: 1, squash: 1, swimming: 1, team: 1, tennis: 3, university_cus: 1, yoga_pilates: 3 });
  const all = ["parma", "milano", "bologna"].flatMap((c) => file(c).venues.map((v) => ({ ...v, city: c })));
  assert.ok(all.every((v) => v.website === null && SPORT_KINDS.includes(v.kind_detail as any)));
  assert.deepEqual(["parma", "milano", "bologna"].map((c) => count(c, (v) => v.address === null)), [5, 12, 8]);
  assert.deepEqual(all.filter((v) => v.outside_city).map((v) => v.name).sort(), ["ABC Studios Milano", "Bowling San Lazzaro", "Reno Bowling Casalecchio"]);
  assert.deepEqual(all.filter((v) => v.members_only).map((v) => v.name), ["Tennis Club Milano Alberto Bonacossa"]);
  assert.match(file("milano").venues.find((v) => v.name.startsWith("Tennis Club Milano"))!.source_note, /members only \(to be verified\)/);
  assert.equal(file("bologna").venues.filter((v) => v.name.startsWith("CUS Record") || v.name.startsWith("CUS Bologna")).length, 4, "CUS Record / CUS Bologna appear once per kind with distinct names");
  // validation rejects
  assert.ok(validateSportFile({ city: "parma", venues: [sp("X", { kind_detail: "golf" })] }).length);
  assert.ok(validateSportFile({ city: "parma", venues: [sp("X", { website: "http://x.it" })] }).length);
  assert.ok(validateSportFile({ city: "parma", venues: [sp("X", { source_note: "" })] }).length, "source_note is required");
  assert.ok(validateSportFile({ city: "parma", venues: [{ ...sp("X"), price: "10 €", rating: 5 } as any] }).length, "no prices or ratings");
  assert.ok(validateSportFile({ city: "parma", venues: [sp("Gym Uno", { address: "Via A 1" }), sp("gym  uno!", { address: "via a 1" })] }).length, "duplicate by name + address");
  assert.deepEqual(validateSportFile({ city: "parma", venues: [sp("Gym Uno", { address: "Via A 1" }), sp("Gym Uno", { address: "Via B 2" })] }), [], "same name, other address: not a duplicate here");
  assert.ok(validateSportFile({ city: "roma" as any, venues: [] }).length);
});

test("seed: creates per city, is idempotent, never erases with a null, and a name clash with another venue type is reported", { skip }, async () => {
  await reset();
  const r = await seedAllSports(h.db, DATA);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([c, x]) => [c, x.created])), { bologna: 21, milano: 33, parma: 13 });
  const rows = (await h.db.query("SELECT city, count(*)::int n FROM venues WHERE type = 'sport' GROUP BY city ORDER BY city")).rows;
  assert.deepEqual(rows, [{ city: "bologna", n: 21 }, { city: "milano", n: 33 }, { city: "parma", n: 13 }]);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM venues WHERE type = 'sport' AND source_note IS NULL")).rows[0].n, 0);
  assert.deepEqual((await h.db.query("SELECT name, city FROM venues WHERE type = 'sport' AND outside_city ORDER BY name")).rows.map((x) => x.name), ["ABC Studios Milano", "Bowling San Lazzaro", "Reno Bowling Casalecchio"]);
  assert.deepEqual((await h.db.query("SELECT name FROM venues WHERE type = 'sport' AND members_only")).rows.map((x) => x.name), ["Tennis Club Milano Alberto Bonacossa"]);
  const again = await seedAllSports(h.db, DATA);
  assert.deepEqual(Object.values(again).map((x) => [x.created, x.updated, x.unchanged]), [[0, 0, 21], [0, 0, 33], [0, 0, 13]], "second run changes nothing");
  // an address arrives later; a null in the file never erases it
  await seedSports(h.db, { city: "parma", venues: [sp("La Raquette", { kind_detail: "tennis", address: "Via Prova 1" })] });
  assert.equal((await h.db.query("SELECT address FROM venues WHERE name = 'La Raquette'")).rows[0].address, "Via Prova 1");
  await seedAllSports(h.db, DATA);
  assert.equal((await h.db.query("SELECT address FROM venues WHERE name = 'La Raquette'")).rows[0].address, "Via Prova 1");
  // same name, other address -> skipped, and a venue of another type is never taken over
  const s = await seedSports(h.db, { city: "parma", venues: [sp("Bowling Parma", { kind_detail: "bowling", address: "Via Altra 9" })] });
  assert.equal(s.skipped.length, 1);
  await h.db.query("INSERT INTO venues (city, name, type) VALUES ('parma', 'Palestra Uno', 'cafe')");
  const t = await seedSports(h.db, { city: "parma", venues: [sp("Palestra Uno", { kind_detail: "facility" })] });
  assert.match(t.skipped[0].reason, /cafe|same name/);
  await assert.rejects(seedSports(h.db, { city: "parma", venues: [sp("Bad", { kind_detail: "golf" })] }), /invalid/);
  await h.db.query("DELETE FROM venues WHERE name = 'Palestra Uno'");
});

test("cards: a missing address or website is not printed; the map link is built from the name and the city; «за городом» for outside_city", () => {
  const dry = card({ name: "La Raquette", kind_detail: "tennis" });
  assert.match(dry, /^🎾 <b>La Raquette<\/b>\nтеннис\n🗺 <a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=La%20Raquette%2C%20%D0%9F%D0%B0%D1%80%D0%BC%D0%B0">Карта<\/a>$/);
  assert.doesNotMatch(dry, /📍|null|None|undefined|🔗/);
  assert.equal(nameMapUrl("A & B", "milano"), "https://www.google.com/maps/search/?api=1&query=A%20%26%20B%2C%20%D0%9C%D0%B8%D0%BB%D0%B0%D0%BD");
  const out = card({ name: "ABC Studios Milano", kind_detail: "dance", address: "Via Alberto Martini 20, Cinisello Balsamo", outside_city: true }, "milano");
  assert.match(out, /^💃 <b>ABC Studios Milano<\/b>\nтанцы · за городом\n📍 Via Alberto Martini 20, Cinisello Balsamo\n🗺/);
  assert.match(card({ name: "A & B", kind_detail: "squash", website: "https://a.it/", suggested_by: "5" }), /A &amp; B<\/b>[\s\S]*🔗 <a href="https:\/\/a\.it\/">Сайт<\/a>[\s\S]*👥 от участников/);
  assert.match(card({ name: "Alma Gym Unione", kind_detail: "facility" }), /^🏅 <b>Alma Gym Unione<\/b>\nспортивный комплекс/, "facility: no group emoji");
  assert.match(card({ name: "TC", kind_detail: "tennis", members_only: true }), /^🎾 <b>TC<\/b>\nтеннис · возможно, только для членов клуба\n/);
  assert.match(card({ name: "Strano", kind_detail: null }), /^🏅 <b>Strano<\/b>\n🗺/);
});

// ---------------------------------------------------------------- groups
test("groups: every kind lands in its group; facility and unknown go to «Другое»; counts per city", () => {
  const key = (k: string | null) => groupOf("sport", k).key;
  assert.deepEqual(["university_cus", "climbing", "run_club", "tennis", "padel", "squash", "dance", "billiards", "bowling", "martial_arts", "swimming", "team", "yoga_pilates", "facility", null].map(key),
    ["cus", "climb", "run", "racket", "racket", "racket", "dance", "cue", "cue", "martial", "swim", "team", "yoga", "other", "other"]);
  assert.deepEqual(GROUPS.sport!.map((g) => `${g.emoji} ${g.label}`), ["🎓 Университетский спорт (CUS)", "🧗 Скалодромы", "🏃 Беговые клубы", "🎾 Теннис, падел и сквош", "💃 Танцы", "🎱 Бильярд и боулинг", "🥋 Единоборства", "🏊 Плавание", "🏀 Командные игры", "🧘 Йога и пилатес"]);
  const covered = GROUPS.sport!.flatMap((g) => g.kindDetails);
  assert.deepEqual([...SPORT_KINDS].filter((k) => !covered.includes(k)), ["facility"]);
  const c = (city: string) => Object.fromEntries(countGroups("sport", file(city).venues.map((v) => v.kind_detail)).map((x) => [x.group.key, x.count]));
  assert.deepEqual(c("milano"), { cus: 2, climb: 4, run: 4, racket: 3, dance: 5, cue: 2, martial: 4, swim: 6, team: 1, yoga: 2 });
  assert.deepEqual(c("bologna"), { cus: 1, climb: 3, run: 1, racket: 4, dance: 1, cue: 2, martial: 3, swim: 1, team: 1, yoga: 3, other: 1 });
});

// ---------------------------------------------------------------- the bot
test("«Спорт»: meetups stay the default; [🏅 Секции и клубы] opens the group screen, then a group, 5 per page; every message is far below Telegram's limit", { skip }, async () => {
  await reset();
  await seedAllSports(h.db, DATA);
  const place = (await h.db.query("INSERT INTO activity_sport (name) VALUES ('Parco') RETURNING id")).rows[0].id;
  void place;
  const b = bot();
  await toSport(b, "milano");
  assert.doesNotMatch(b.text(), /Milanosport/, "the default answer is not the places list");
  assert.equal(b.labels()[0], "🎓 Университетский спорт (CUS) · 2", "the groups are right under the answer, no extra step");
  assert.equal(b.data()[0], "f:g:cus");
  await b.press("f:g:pl");
  console.log("--- sport group screen (Milan) ---\n" + b.text() + "\n" + b.labels().join(" | ") + "\n");
  assert.match(b.text(), /Секции и клубы · Милан/);
  assert.match(b.text(), /Мест: 33/);
  assert.deepEqual(b.labels().slice(0, 11), ["🎓 Университетский спорт (CUS) · 2", "🧗 Скалодромы · 4", "🏃 Беговые клубы · 4", "🎾 Теннис, падел и сквош · 3", "💃 Танцы · 5", "🎱 Бильярд и боулинг · 2", "🥋 Единоборства · 4", "🏊 Плавание · 6", "🏀 Командные игры · 1", "🧘 Йога и пилатес · 2", "Все · 33"]);
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
  await b.press("f:g:swim");
  assert.match(b.text(), /Плавание \(1\/2\)/);
  assert.equal((b.text().match(/\n\n🏊 <b>/g) ?? []).length, PAGE_SIZE);
  assert.ok(b.data().includes("f:p") && b.data().includes("f:g:gb") && b.data().includes("f:g:b"));
  await b.press("f:p");
  assert.match(b.text(), /\(2\/2\)/);
  assert.equal((b.text().match(/\n\n🏊 <b>/g) ?? []).length, 1, "6 = 5 + 1");
  assert.ok(!b.data().includes("f:p"));
  await b.press("f:g:gb");
  assert.match(b.text(), /Мест: 33/);
  await b.press("f:g:all");
  assert.match(b.text(), /\(1\/7\)/, "33 places = 7 pages");
  let longest = 0;
  for (let i = 0; i < 6; i++) { await b.press("f:p"); longest = Math.max(longest, b.text().length); }
  assert.match(b.text(), /\(7\/7\)/);
  assert.equal((b.text().match(/\n\n[^\n]*<b>/g) ?? []).length, 3, "33 = 6 × 5 + 3");
  assert.ok(longest < 2500, `a page is ${longest} chars, far below Telegram's 4096`);
  await b.press("f:g:b");
  assert.doesNotMatch(b.text(), /Milanosport/);
  assert.equal(b.labels()[0], "🎓 Университетский спорт (CUS) · 2");
});

test("Parma and Bologna: groups, «Другое» only where it has places, null-address cards, no button in a city without sport places, other types untouched", { skip }, async () => {
  await reset();
  await seedAllSports(h.db, DATA);
  const p = bot(1);
  await toSport(p, "parma"); await p.press("f:g:pl");
  assert.match(p.text(), /Мест: 13/);
  assert.deepEqual(p.labels().slice(0, 6), ["🎓 Университетский спорт (CUS) · 1", "🧗 Скалодромы · 1", "🎾 Теннис, падел и сквош · 2", "💃 Танцы · 2", "🎱 Бильярд и боулинг · 1", "🥋 Единоборства · 3"]);
  assert.ok(!p.labels().some((l: string) => l.startsWith("📍 Другое")), "no «Другое» in Parma");
  await p.press("f:g:cus");
  assert.match(p.text(), /🎓 <b>CUS Parma<\/b>\nуниверситетский спорт \(CUS\)\n🗺/);
  assert.doesNotMatch(p.text(), /null|None|undefined/);
  const bo = bot(2);
  await toSport(bo, "bologna"); await bo.press("f:g:pl");
  assert.ok(bo.labels().includes("📍 Другое · 1"));
  await bo.press("f:g:other");
  assert.match(bo.text(), /Alma Gym Unione/);
  await bo.press("f:g:gb"); await bo.press("f:g:cue");
  assert.match(bo.text(), /за городом/);
  assert.equal((bo.text().match(/за городом/g) ?? []).length, 2);
  await h.db.query("DELETE FROM venues WHERE type = 'sport' AND city = 'bologna'");
  const none = bot(3);
  await toSport(none, "bologna");
  assert.ok(!none.labels().includes("🏅 Секции и клубы"));
  assert.equal(await placesView(h.db, "bologna", "sport", "pl", 0), null);
  const other = bot(4);
  await other.say("/events"); await other.press("f:c:parma"); await other.press("f:d:today"); await other.press("f:t:cinema");
  assert.ok(!other.labels().includes("🏅 Секции и клубы"));
});

// ---------------------------------------------------------------- admin and /suggest
test("admin: /venues sport <city>; /addvenue … | sport:<kind>; strangers get nothing", { skip }, async () => {
  await reset();
  await seedAllSports(h.db, DATA);
  const b = bot(777);
  await b.say("/venues sport milano");
  const t = b.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n");
  assert.match(t, /Спорт · milano: 33/);
  assert.match(t, /🏊 Плавание: 6/);
  assert.match(t, /Без раздела: нет/);
  assert.match(t, /Milanosport Cambini Fossati/);
  await b.say("/addvenue Boulder Uno | Via Roma 1 | https://boulder.example/ | sport:climbing | | milano");
  assert.match(b.text(), /Добавлено: Boulder Uno \(milano, спорт\)/);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, website, outside_city FROM venues WHERE name = 'Boulder Uno'")).rows[0], { type: "sport", kind_detail: "climbing", website: "https://boulder.example/", outside_city: false });
  await b.say("/addvenue Boulder Uno | Via Roma 1 | - | sport:climbing | | milano");
  assert.match(b.text(), /Уже есть, без изменений/);
  await b.say("/addvenue Fuori Uno | - | - | sport:bowling | outside | bologna");
  assert.equal((await h.db.query("SELECT outside_city FROM venues WHERE name = 'Fuori Uno'")).rows[0].outside_city, true);
  await b.say("/addvenue Zzz | - | - | sport:golf | | milano");
  assert.match(b.text(), /Не сохранено/);
  assert.equal(parseAddSport("/addvenue Bebop | - | - | disco"), null);
  const s = bot(5);
  await s.say("/venues sport milano");
  assert.equal(s.calls.filter((c) => /Спорт · milano/.test(c.body?.text ?? "")).length, 0);
});

test("/suggest «Спорт»: fields unchanged; the approved place is a venue of type sport with the mapped kind; the mapping covers every option", { skip }, async () => {
  await reset();
  assert.deepEqual(SUGGEST_SPORT_TO_KIND, { run: "run_club", gym: "facility", pool: "swimming", climbing: "climbing", tennis: "tennis", football: "team", other: null });
  const b = bot(900);
  await b.say("/suggest"); await b.press("sg:c:parma"); await b.press("sg:t:sport");
  await b.say("Boulder Parma"); await b.say("Via Sasso 4");
  assert.deepEqual(b.labels().slice(0, 7), ["бег", "зал", "бассейн", "скалодром", "теннис", "футбол", "другое"]);
  await b.press("sg:o:3"); // climbing
  await b.press("sg:o:0"); // indoor
  await b.press("sg:o:1"); // booking: yes
  await b.press("sg:s"); await b.press("sg:s"); await b.press("sg:s"); // price, link, note
  assert.match(b.text(), /Проверьте предложение/);
  await b.press("sg:go");
  const id = (await h.db.query("SELECT id FROM events WHERE suggest_kind = 'sport'")).rows[0].id;
  await approveEvent(h.db, id);
  assert.deepEqual((await h.db.query("SELECT type, kind_detail, address FROM venues WHERE name = 'Boulder Parma'")).rows[0], { type: "sport", kind_detail: "climbing", address: "Via Sasso 4" });
  const v = await placesView(h.db, "parma", "sport", "g:all", 0);
  assert.match(v!.messages[0], /Boulder Parma<\/b>\nскалодром\n📍 Via Sasso 4[\s\S]*👥 от участников/);
});
