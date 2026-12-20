/* eslint-disable @typescript-eslint/no-explicit-any */
// Admin-only usage analytics: allowlist, failure isolation, /stats numbers per period, admin-only access (bot and API), purge.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { USAGE_EVENTS, logUsage, purgeUsageEvents } from "../analytics/usage.ts";
import { computeStats, computeTop, formatStats, formatTop, parsePeriod, type Stats } from "../analytics/stats.ts";
import { adminStatsResponse } from "../analytics/adminApi.ts";
import { submitEvent, approveEvent, rejectEvent } from "./userEvents.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
const NOW = new Date("2026-12-20T12:00:00Z"); // Sunday noon in Rome
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * 86_400_000 - hours * 3_600_000);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", TELEGRAM_API_BASE: "http://tg.local" };

before(async () => {
  if (skip) return;
  h = await makeDb();
  // the Mini App tables are not part of the events test schema: minimal versions with the columns the stats read
  await h.db.query(`CREATE TABLE profiles (id serial PRIMARY KEY, telegram_id bigint UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE meetups (id serial PRIMARY KEY, creator_id int, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE meetup_invitations (id serial PRIMARY KEY, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), responded_at timestamptz)`);
  const ev = (id: number, event: string, when: Date, city: string | null = null, kind: string | null = null) =>
    h.db.query("INSERT INTO usage_events (tg_user_id, event, ts, city, kind) VALUES ($1,$2,$3,$4,$5)", [id, event, when, city, kind]);
  // users: 1 (old, profile 40 d ago), 2 (profile 3 d ago), 3 (bot only, first event 1 d ago), 4 (bot_user_prefs only, no events)
  await h.db.query("INSERT INTO profiles (telegram_id, created_at) VALUES (1,$1),(2,$2)", [ago(40), ago(3)]);
  await h.db.query("INSERT INTO bot_user_prefs (telegram_id, city) VALUES (4,'parma')");
  await ev(1, "mini_app_open", ago(0, 1)); // 1 h ago (today)
  await ev(1, "mini_app_open", ago(5));
  await ev(2, "mini_app_open", ago(3));
  await ev(3, "bot_start", ago(1, 2)); // 26 h ago: outside the 24 h snapshot
  await ev(1, "places_list_opened", ago(0, 2), "parma", "cafe");
  await ev(1, "places_list_opened", ago(2), "parma", "cafe");
  await ev(2, "places_list_opened", ago(2), "milano", "club");
  await ev(4, "places_list_opened", ago(20), "bologna", "cafe");
  await ev(2, "suggestion_approved", ago(1, 2));
  await ev(1, "suggestion_rejected", ago(10));
  await ev(3, "gate_blocked", ago(1, 2), null, "bot");
  await ev(3, "gate_passed", ago(0, 3), null, "bot");
  await ev(1, "bot_start", ago(100)); // outside the 30 d window, inside "all"
  await h.db.query("INSERT INTO meetups (creator_id, created_at) VALUES (1,$1),(1,$2),(2,$3)", [ago(0, 1), ago(4), ago(50)]);
  await ev(1, "bot_message", ago(0, 1)); await ev(1, "bot_message", ago(2)); await ev(1, "bot_message", ago(40)); await ev(3, "bot_message", ago(1, 2));
  await ev(1, "bot_callback", ago(2), null, "f:g"); await ev(1, "bot_callback", ago(2), null, "f:g"); await ev(3, "bot_callback", ago(1, 2), null, "f:c"); await ev(4, "bot_callback", ago(20), null, "sg:t");
  // suggestions (events table): who, kind (null = an event, otherwise a place), status, when
  const sg = (n: number, who: number, kind: string | null, status: string, when: Date) =>
    h.db.query("INSERT INTO events (city, title, start_at, place_name, category, status, fingerprint, submitted_by_telegram_id, submitted_at, suggest_kind) VALUES ('parma', $1, $2, 'X', 'other', $3, $4, $5, $6, $7)", [`S${n}`, ago(-5), status, `fp${n}`, who, when, kind]);
  await sg(1, 1, null, "ok", ago(2)); await sg(2, 1, "cafe", "needs_review", ago(1, 2)); await sg(3, 2, "club", "rejected", ago(3));
  await sg(4, 2, null, "ok", ago(20)); await sg(5, 3, null, "needs_review", ago(50));
  await h.db.query("INSERT INTO meetup_invitations (status, created_at, responded_at) VALUES ('accepted',$1,$2),('pending',$1,NULL),('declined',$3,$3),('accepted',$4,$4)", [ago(1), ago(0, 5), ago(8), ago(60)]);
});
after(async () => { if (h) await h.drop(); });

test("allowlist: unknown events are refused, nothing is written; city/kind that are not short codes are dropped", { skip }, async () => {
  const before = Number((await h.db.query("SELECT count(*) AS n FROM usage_events")).rows[0].n);
  assert.equal(await logUsage(h.db, 5, "login_with_password"), false);
  assert.equal(await logUsage(h.db, 5, "DROP TABLE"), false);
  assert.equal(await logUsage(h.db, -5, "bot_start"), false); // dev-login ids are not Telegram users
  assert.equal(await logUsage(h.db, 5, "bot_start", { city: "Parma, Via Roma 1", kind: "x".repeat(50) }), true);
  const r = (await h.db.query("SELECT city, kind FROM usage_events WHERE tg_user_id = 5")).rows;
  assert.deepEqual(r, [{ city: null, kind: null }]);
  assert.equal(Number((await h.db.query("SELECT count(*) AS n FROM usage_events")).rows[0].n), before + 1);
  await h.db.query("DELETE FROM usage_events WHERE tg_user_id = 5");
  assert.equal(USAGE_EVENTS.length, 13);
});

test("a failing log never throws and never breaks the flow it sits in", { skip }, async () => {
  const broken = { query: async () => { throw new Error("db down"); } } as any;
  assert.equal(await logUsage(broken, 5, "bot_start"), false);
  assert.equal(await logUsage(null, 5, "bot_start"), false);
  assert.equal(await purgeUsageEvents(broken, NOW), 0);
  // a real flow on a database whose usage table is gone still works: submitting a suggestion
  const { db } = await makeDb().then((x) => ({ db: x.db, drop: x.drop }));
  await db.query("DROP TABLE usage_events");
  const res = await submitEvent(db, 321, { city: "parma", type: "exhibition", title: "Mostra di prova", date: "2026-12-28", time: "18:00", place: "Galleria Test" }, { env: ENV, now: NOW } as any);
  assert.ok(res.ok || res.code === "invalid", "the submit result is a normal answer, not an exception");
});

test("periods: today / 7d / 30d / all give the seeded numbers", { skip }, async () => {
  const today = await computeStats(h.db, "today", NOW);
  assert.equal(today.usersActive, 2); // since Rome midnight: user 1 (1-2 h ago) and user 3 (gate_passed 3 h ago)
  const d7 = await computeStats(h.db, "7d", NOW, { gate: true });
  assert.equal(d7.usersTotal, 4);
  assert.equal(d7.usersActive, 3); // 1, 2, 3
  assert.equal(d7.usersNew, 2); // user 2 (profile 3 d ago) and user 3 (first event 1 d ago)
  assert.equal(d7.dau, 2); // last 24 h: user 1 (1 h ago) and user 3 (gate_passed 3 h ago)
  assert.equal(d7.mau, 4); // user 4 appears 20 days ago
  assert.equal(d7.appOpenUsers, 2); // users 1 and 2
  assert.equal(d7.botTapUsers, 2); // users 1 and 3 tapped in the last 7 days (user 2's tap is 20 days old)
  assert.equal(d7.botTaps, 3);
  assert.equal(d7.botMessages, 3); // the 40-day-old one is outside
  assert.equal(d7.meetupsCreated, 2);
  assert.equal(d7.meetupCreators, 1);
  assert.equal(d7.invitationsSent, 2);
  assert.equal(d7.invitationsAccepted, 1);
  assert.equal(d7.acceptanceRate, 50);
  assert.deepEqual(d7.topCities, [{ key: "parma", n: 2 }, { key: "milano", n: 1 }]);
  assert.deepEqual(d7.topTypes, [{ key: "cafe", n: 2 }, { key: "club", n: 1 }]);
  assert.deepEqual([d7.suggesters, d7.suggestedPlaces, d7.suggestedEvents, d7.approved, d7.rejected], [2, 2, 1, 1, 1]);
  assert.equal(d7.pending, 2); // the queue right now, whatever the period
  assert.deepEqual([d7.gateBlocked, d7.gatePassed, d7.gate], [1, 1, true]);
  const d30 = await computeStats(h.db, "30d", NOW);
  assert.equal(d30.meetupsCreated, 2);
  assert.equal(d30.invitationsSent, 3);
  assert.deepEqual([d30.suggesters, d30.suggestedEvents, d30.approved, d30.rejected], [2, 2, 2, 1]);
  assert.equal(d30.botTapUsers, 3);
  assert.deepEqual(d30.topCities[0], { key: "parma", n: 2 });
  assert.equal(d30.topCities.length, 3);
  const all = await computeStats(h.db, "all", NOW);
  assert.equal(all.meetupsCreated, 3);
  assert.equal(all.meetupCreators, 2);
  assert.equal(all.invitationsSent, 4);
  assert.equal(all.invitationsAccepted, 2);
  assert.equal(all.suggesters, 3);
  assert.equal(all.usersNew, 4); // every user has a dated first sighting (user 4 from the event 20 days ago)
  assert.equal(all.trackedSince, ago(100).toISOString());
});

test("/stats top: button kinds by taps, the period applies", { skip }, async () => {
  const t7 = await computeTop(h.db, "7d", NOW);
  assert.deepEqual(t7.rows, [{ key: "f:g", n: 2 }, { key: "f:c", n: 1 }]);
  assert.deepEqual((await computeTop(h.db, "30d", NOW)).rows.map((r) => r.key), ["f:g", "f:c", "sg:t"]);
  const text = formatTop(t7);
  assert.match(text, /Кнопки · 7 дней\n🔘 Buttons · 7 days/);
  assert.match(text, /1\. <code>f:g<\/code> Группа мест \/ Place group — <b>2<\/b>/);
});

const ZERO: Stats = {
  period: "7d", from: "2026-12-13T12:00:00.000Z", to: "2026-12-20T12:00:00.000Z", trackedSince: null, gate: false,
  usersTotal: 0, usersNew: 0, usersActive: 0, dau: 0, wau: 0, mau: 0, appOpenUsers: 0, botTapUsers: 0, botMessages: 0, botTaps: 0,
  meetupCreators: 0, meetupsCreated: 0, invitationsSent: 0, invitationsAccepted: 0, acceptanceRate: 0, topCities: [], topTypes: [],
  suggesters: 0, suggestedPlaces: 0, suggestedEvents: 0, approved: 0, rejected: 0, pending: 0, gatePassed: 0, gateBlocked: 0,
};

test("formatter: bilingual labels, sections, bold numbers, zeros and empty tops, never «н/д»", () => {
  const text = formatStats(ZERO);
  assert.match(text, /^📊 Статистика · 7 дней\n📊 Stats · 7 days/);
  for (const label of ["👥 Люди / People", "📱 Использование / Usage", "🤝 Встречи / Meetups", "📍 Места / Places", "💡 Предложения / Suggestions",
    "Всего / Total: <b>0</b>", "Новых / New: <b>0</b>", "Активных / Active: <b>0</b> (сутки <b>0</b> · неделя <b>0</b> · месяц <b>0</b>)",
    "Открыли мини-апп / Opened mini app: <b>0</b> чел.", "Нажали кнопки в боте / Tapped bot buttons: <b>0</b> чел.", "Сообщений боту / Messages to the bot: <b>0</b>", "Нажатий кнопок / Button taps: <b>0</b>",
    "Создали встречу / Created a meetup: <b>0</b> чел. · <b>0</b> встреч", "Приглашений / Invitations: <b>0</b> · принято / accepted <b>0</b> (0%)",
    "Города / Cities: —", "Типы / Types: —", "Предложили / Suggested: <b>0</b> чел.", "Одобрено / Approved <b>0</b> · Отклонено / Rejected <b>0</b> · Ждут / Pending <b>0</b>"]) assert.ok(text.includes(label), label);
  assert.ok(!/н\/д|undefined|NaN|null/.test(text));
  assert.ok(!text.includes("Подписка"), "no gate section when the gate is not configured");
  assert.match(text, /ℹ️ События пока не собираются/); // nothing logged yet
  assert.ok(text.length < 4096);
});

test("formatter: the gate section only with a configured gate; the footnote only when the period starts before the log", () => {
  const withGate = formatStats({ ...ZERO, gate: true, gatePassed: 5, gateBlocked: 2 });
  assert.match(withGate, /🔒 Подписка \/ Channel gate\n─+\nПропущено \/ Passed <b>5<\/b> · Остановлено \/ Blocked <b>2<\/b>/);
  const since = "2026-12-10T08:00:00.000Z";
  assert.ok(!formatStats({ ...ZERO, trackedSince: since }).includes("ℹ️"), "the 7-day window (from 13 Dec) is fully covered");
  assert.match(formatStats({ ...ZERO, trackedSince: since, period: "all", from: new Date(0).toISOString() }), /ℹ️ События собираются с 10\.12\.2026 \/ Events tracked since 10\.12\.2026$/);
  assert.match(formatStats({ ...ZERO, trackedSince: "2026-12-18T08:00:00.000Z" }), /События собираются с 18\.12\.2026/);
});

test("formatter: titles per period and HTML escaping of everything that comes from data", () => {
  for (const [p, ru, en] of [["today", "сегодня", "today"], ["30d", "30 дней", "30 days"], ["all", "всё время", "all time"]] as const)
    assert.match(formatStats({ ...ZERO, period: p }), new RegExp(`📊 Статистика · ${ru}\\n📊 Stats · ${en}`));
  const text = formatStats({ ...ZERO, topCities: [{ key: "parma", n: 21 }, { key: "milano", n: 9 }, { key: "<b>x</b>", n: 1 }], topTypes: [{ key: "a&b", n: 2 }] });
  assert.match(text, /Города \/ Cities: Парма <b>21<\/b> · Милан <b>9<\/b> · &lt;b&gt;x&lt;\/b&gt; <b>1<\/b>/);
  assert.match(text, /Типы \/ Types: a&amp;b <b>2<\/b>/);
  assert.match(formatTop({ period: "7d", trackedSince: null, from: ZERO.from, rows: [{ key: "x<y", n: 1 }] }), /<code>x&lt;y<\/code>/);
  assert.match(formatTop({ period: "7d", trackedSince: "2026-01-01T00:00:00Z", from: ZERO.from, rows: [] }), /Топ-10 нажатий \/ Top 10 taps\n─+\n—/);
});

test("parsePeriod and the real report: aggregates only, no ids, HTML", { skip }, async () => {
  assert.equal(parsePeriod(undefined), "7d");
  assert.equal(parsePeriod("30D"), "30d");
  assert.equal(parsePeriod("year"), null);
  const text = formatStats(await computeStats(h.db, "7d", NOW, { gate: true }));
  console.log("--- /stats 7d (fixture data) ---\n" + text + "\n");
  assert.match(text, /Всего \/ Total: <b>4<\/b>/);
  assert.match(text, /Парма <b>2<\/b> · Милан <b>1<\/b>/);
  assert.match(text, /принято \/ accepted <b>1<\/b> \(50%\)/);
  assert.match(text, /Пропущено \/ Passed <b>1<\/b> · Остановлено \/ Blocked <b>1<\/b>/);
  assert.ok(!/\b(777|321)\b/.test(text.replace(/<[^>]+>/g, "")));
});

function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  }) as unknown as typeof fetch;
  return { f, calls, texts: () => calls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text)) };
}
const dm = (id: number, text: string) => ({ message: { chat: { id, type: "private" }, from: { id }, text, message_id: 1 } });

test("/stats: the admin gets the numbers (default 7d, a period argument), a bad period gets a usage line", { skip }, async () => {
  const t = fakeTg();
  await handleUpdate(dm(777, "/stats") as any, { db: h.db, env: ENV, f: t.f, now: NOW });
  assert.match(t.texts()[0], /Статистика · 7 дней/);
  assert.equal(t.calls.find((x) => x.method === "sendMessage")!.body.parse_mode, "HTML");
  await handleUpdate(dm(777, "/stats all") as any, { db: h.db, env: ENV, f: t.f, now: NOW });
  assert.match(t.texts()[1], /всё время/);
  await handleUpdate(dm(777, "/stats top 30d") as any, { db: h.db, env: ENV, f: t.f, now: NOW });
  assert.match(t.texts()[2], /Buttons · 30 days/);
  await handleUpdate(dm(777, "/stats year") as any, { db: h.db, env: ENV, f: t.f, now: NOW });
  assert.match(t.texts()[3], /Period/);
});

test("/stats: a non-admin gets exactly what an unknown command gets, no numbers, no hint; empty ADMIN_TELEGRAM_ID disables it", { skip }, async () => {
  const stranger = fakeTg();
  await handleUpdate(dm(55, "/stats") as any, { db: h.db, env: ENV, f: stranger.f, now: NOW });
  const unknown = fakeTg();
  await handleUpdate(dm(55, "/nosuchcommand") as any, { db: h.db, env: ENV, f: unknown.f, now: NOW });
  assert.deepEqual(stranger.texts(), unknown.texts());
  assert.ok(!stranger.texts().join("\n").match(/Статистика|админ|admin/i));
  const off = fakeTg();
  await handleUpdate(dm(777, "/stats") as any, { db: h.db, env: { ...ENV, ADMIN_TELEGRAM_ID: "" }, f: off.f, now: NOW });
  assert.ok(!off.texts().join("\n").includes("Статистика"));
  const group = fakeTg();
  await handleUpdate({ message: { chat: { id: -100, type: "supergroup" }, from: { id: 777 }, text: "/stats", message_id: 1 } } as any, { db: h.db, env: ENV, f: group.f, now: NOW });
  assert.ok(!group.texts().join("\n").includes("Статистика"), "never in a group");
});

function initData(user: object, token = ENV.TELEGRAM_BOT_TOKEN) {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: "q", user: JSON.stringify(user) });
  const dcs = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  p.set("hash", createHmac("sha256", createHmac("sha256", "WebAppData").update(token).digest()).update(dcs).digest("hex"));
  return p.toString();
}
const get = (data: string | null, qs = "") => new Request(`http://x/api/admin/stats${qs}`, { headers: data ? { "x-telegram-init-data": data } : {} });

test("API: admin with valid initData gets JSON; everyone else (none, forged, other user, ADMIN unset) gets the same 404", { skip }, async () => {
  const ok = await adminStatsResponse(get(initData({ id: 777, first_name: "A" }), "?period=30d"), ENV, h.db, NOW);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.period, "30d");
  assert.equal(body.meetupsCreated, 2);
  assert.ok(!JSON.stringify(body).includes("777"));
  const refused = [
    await adminStatsResponse(get(null), ENV, h.db, NOW),
    await adminStatsResponse(get("hash=abc&user=%7B%22id%22%3A777%7D"), ENV, h.db, NOW),
    await adminStatsResponse(get(initData({ id: 777, first_name: "A" }, "9:other")), ENV, h.db, NOW),
    await adminStatsResponse(get(initData({ id: 55, first_name: "B" })), ENV, h.db, NOW),
    await adminStatsResponse(get(initData({ id: 777, first_name: "A" })), { ...ENV, ADMIN_TELEGRAM_ID: "" }, h.db, NOW),
  ];
  for (const r of refused) { assert.equal(r.status, 404); assert.equal(await r.text(), "Not found"); }
  assert.equal((await adminStatsResponse(get(initData({ id: 777, first_name: "A" }), "?period=year"), ENV, h.db, NOW)).status, 400);
});

test("purge: rows older than 180 days go, newer stay", { skip }, async () => {
  await h.db.query("INSERT INTO usage_events (tg_user_id, event, ts) VALUES (9,'bot_start',$1),(9,'bot_start',$2)", [ago(181), ago(179)]);
  assert.equal(await purgeUsageEvents(h.db, NOW), 1); // only the 181-day row; the seeded 100-day row and the 179-day row stay
  assert.equal(Number((await h.db.query("SELECT count(*) AS n FROM usage_events WHERE tg_user_id = 9")).rows[0].n), 1);
});

test("moderation logs the author's outcome once; a repeated click logs nothing", { skip }, async () => {
  const mk = async (title: string) => {
    const r: any = await submitEvent(h.db, 600, { city: "parma", type: "exhibition", title, date: "2026-12-28", time: "18:00", place: "Galleria Test" }, { env: ENV, now: NOW } as any);
    return r;
  };
  const a = await mk("Mostra Uno");
  if (!a.ok) return; // submission rules are covered elsewhere; here only the logging matters
  const n = async (e: string) => Number((await h.db.query("SELECT count(*) AS n FROM usage_events WHERE event = $1 AND tg_user_id = 600", [e])).rows[0].n);
  assert.equal(await n("suggestion_submitted"), 1);
  await approveEvent(h.db, a.id);
  await approveEvent(h.db, a.id);
  assert.equal(await n("suggestion_approved"), 1);
  await rejectEvent(h.db, a.id, null);
  await rejectEvent(h.db, a.id, null);
  assert.equal(await n("suggestion_rejected"), 1);
});

test("bot traffic: a private message and a user button tap are counted (prefix only); admin commands, groups, moderation buttons and bots are not", { skip }, async () => {
  const mine = async (event: string, user: number) => (await h.db.query("SELECT kind FROM usage_events WHERE event = $1 AND tg_user_id = $2 ORDER BY id", [event, user])).rows.map((r: any) => r.kind);
  await h.db.query("DELETE FROM usage_events WHERE tg_user_id IN (5, 777, 901, 902, 903)"); // earlier tests ran as a non-admin 777
  const t = fakeTg();
  const c = { db: h.db, env: ENV, f: t.f, now: NOW };
  await handleUpdate(dm(901, "что делать в Парме завтра") as any, c);
  assert.deepEqual(await mine("bot_message", 901), [null]); // the text itself is never stored
  assert.equal(JSON.stringify((await h.db.query("SELECT * FROM usage_events WHERE tg_user_id = 901")).rows).includes("Парме"), false);
  await handleUpdate({ callback_query: { id: "1", from: { id: 901 }, data: "f:g:pl", message: { chat: { id: 901 }, message_id: 5 } } } as any, c);
  await handleUpdate({ callback_query: { id: "2", from: { id: 901 }, data: "f:c:milano", message: { chat: { id: 901 }, message_id: 5 } } } as any, c);
  assert.deepEqual(await mine("bot_callback", 901), ["f:g", "f:c"]); // "pl" / "milano" (the rest of the data) are not stored
  // admin: /stats and the other admin commands are not traffic; an ordinary command from the admin is
  await handleUpdate(dm(777, "/stats") as any, c);
  await handleUpdate(dm(777, "/pending") as any, c);
  await handleUpdate(dm(777, "/help") as any, c);
  assert.deepEqual(await mine("bot_message", 777), [null]);
  // moderation buttons, a group message and a bot are not counted
  await handleUpdate({ callback_query: { id: "3", from: { id: 777 }, data: "um:a:123", message: { chat: { id: 777 }, message_id: 5 } } } as any, c);
  await handleUpdate({ message: { chat: { id: -100, type: "supergroup" }, from: { id: 902 }, text: "/events", message_id: 1 } } as any, c);
  await handleUpdate({ message: { chat: { id: 903, type: "private" }, from: { id: 903, is_bot: true }, text: "hi", message_id: 1 } } as any, c);
  assert.deepEqual(await mine("bot_callback", 777), []);
  assert.deepEqual(await mine("bot_message", 902), []);
  assert.deepEqual(await mine("bot_message", 903), []);
  assert.ok((USAGE_EVENTS as readonly string[]).includes("bot_message") && (USAGE_EVENTS as readonly string[]).includes("bot_callback"));
  assert.equal(await logUsage(h.db, 5, "bot_callback", { kind: "f:g:pl:very-long-callback-payload-here" }), true); // over-long / odd kinds are dropped, not stored
  assert.deepEqual(await mine("bot_callback", 5), [null]);
  await h.db.query("DELETE FROM usage_events WHERE tg_user_id IN (5, 777, 901)");
});
