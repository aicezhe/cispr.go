/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { RATE_LIMIT_PER_MINUTE, allowQuery, answerDay } from "./answer.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
let active: any, inactive: any;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });

const NOW = romeLocal(2026, 12, 19, 10, 0); // Saturday
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, f };
}
async function reset() {
  await h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state");
  active = await addSource(h.db, { name: "A", domain: "a.example" });
  inactive = await addSource(h.db, { name: "B", domain: "b.example", status: "disabled", enabled: false });
}
let n = 0;
async function ev(o: { title?: string; day?: number; hh?: number; end?: Date | null; allDay?: boolean; place?: string; status?: string; src?: any; city?: string; price?: string }) {
  await h.db.query(
    `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, fingerprint, primary_source_id, status, price_type, url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'https://e.example/x')`,
    [o.city ?? "parma", o.title ?? `Evento ${n}`, romeLocal(2026, 12, o.day ?? 19, o.hh ?? 20, 0), o.end ?? null, o.allDay ?? false, o.place ?? "Teatro Regio", `fp${++n}`, (o.src ?? active).id, o.status ?? "ok", o.price ?? "free"],
  );
}
const TODAY = "2026-12-19";
const D = { kind: "day", date: TODAY, label: "today" } as const;

test("empty day: exact sentence, buttons, nothing invented", { skip }, async () => {
  await reset();
  const a = await answerDay(h.db, "parma", D, ENV, TODAY);
  assert.deepEqual(a.messages, ["На сегодня в Парме событий в базе нет."]);
  assert.ok(a.empty);
  assert.deepEqual(a.buttons[0].map((b) => b.text), ["Сегодня", "Завтра", "Выходные"]);
  assert.equal(a.buttons[1][0].text, "Найти компанию");
  assert.equal((await answerDay(h.db, "milano", { kind: "day", date: "2026-12-20", label: "tomorrow" }, ENV, TODAY)).messages[0], "На завтра в Милане событий в базе нет.");
  assert.equal((await answerDay(h.db, "bologna", { kind: "weekend", dates: [TODAY, "2026-12-20"] }, ENV, TODAY)).messages[0], "На выходные в Болонье событий в базе нет.");
  assert.equal((await answerDay(h.db, "parma", { kind: "day", date: "2026-12-25", label: "date" }, ENV, TODAY)).messages[0], "На 25 декабря в Парме событий в базе нет.");
  assert.match((await answerDay(h.db, "parma", { kind: "day", date: "2026-12-01", label: "date" }, ENV, TODAY)).messages[0], /уже прошла/);
});
test("selection: status ok, active source, the right city and day only", { skip }, async () => {
  await reset();
  await ev({ title: "Good" });
  await ev({ title: "Needs review", status: "needs_review" });
  await ev({ title: "Rejected", status: "rejected" });
  await ev({ title: "Inactive source", src: inactive });
  await ev({ title: "Other city", city: "milano" });
  await ev({ title: "Tomorrow", day: 20 });
  const t = (await answerDay(h.db, "parma", D, ENV, TODAY)).messages.join("\n");
  assert.match(t, /Good/);
  for (const bad of ["Needs review", "Rejected", "Inactive source", "Other city", "Tomorrow"]) assert.ok(!t.includes(bad), bad);
  assert.match(t, /^🗓 <b>Сегодня в Парме<\/b>/);
  assert.ok(!/привет|здравствуйте/i.test(t));
});
test("more than 8 events: 8 lines sorted by time + «Ещё»", { skip }, async () => {
  await reset();
  for (let i = 0; i < 11; i++) await ev({ title: `Ev${String(i).padStart(2, "0")}`, hh: 8 + i });
  const a = await answerDay(h.db, "parma", D, ENV, TODAY);
  const text = a.messages.join("\n");
  assert.equal([...text.matchAll(/^\S+ (\d\d:\d\d) ·/gm)].length, 8);
  assert.match(text, /Ещё: .*Ev08.*Ev10/);
  assert.match(a.buttons[1][0].url!, /startapp=event_/);
});
test("multi-day and all-day events are included while they last, under «Ещё» with «до»", { skip }, async () => {
  await reset();
  await ev({ title: "Mostra LEI", day: 1, allDay: true, end: romeLocal(2027, 3, 8, 23, 59) });
  await ev({ title: "Over", day: 1, allDay: true, end: romeLocal(2026, 12, 10, 23, 59) });
  await ev({ title: "Concerto", hh: 21 });
  const t = (await answerDay(h.db, "parma", D, ENV, TODAY)).messages.join("\n");
  assert.match(t, /Ещё: Mostra LEI|Ещё: <a [^>]*>Mostra LEI<\/a> \(до 8 марта\)/);
  assert.ok(!t.includes("Over"));
  assert.match(t, /21:00 · .*Concerto/);
});
test("weekend: both days, sub-headers, Sunday-only when it is Sunday", { skip }, async () => {
  await reset();
  await ev({ title: "Sab", day: 19, hh: 18 });
  await ev({ title: "Dom", day: 20, hh: 11 });
  const t = (await answerDay(h.db, "parma", { kind: "weekend", dates: [TODAY, "2026-12-20"] }, ENV, TODAY)).messages.join("\n");
  assert.match(t, /Выходные в Парме · 19 декабря – 20 декабря/);
  assert.match(t, /<b>сб, 19 декабря<\/b>\n.*Sab/);
  assert.match(t, /<b>вс, 20 декабря<\/b>\n.*Dom/);
});
test("HTML in event data is escaped", { skip }, async () => {
  await reset();
  await ev({ title: "<script>alert(1)</script> & Co", place: "Bar <b>X</b>" });
  const t = (await answerDay(h.db, "parma", D, ENV, TODAY)).messages.join("\n");
  assert.ok(!t.includes("<script>") && !t.includes("<b>X</b>"));
  assert.match(t, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Co/);
});

test("rate limit: 10 a minute per user, a new minute resets, users are independent", { skip }, async () => {
  await reset();
  for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) assert.equal(await allowQuery(h.db, 5, NOW), true, String(i));
  assert.equal(await allowQuery(h.db, 5, NOW), false);
  assert.equal(await allowQuery(h.db, 6, NOW), true);
  assert.equal(await allowQuery(h.db, 5, new Date(NOW.getTime() + 61_000)), true);
});

const priv = (text: string, id = 1, extra: any = {}) => ({ message: { chat: { id, type: "private" }, from: { id }, text, ...extra } });
test("bot: /events answers anyone; the 11th message in a minute gets no reply", { skip }, async () => {
  await reset();
  await ev({ title: "Good" });
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  await handleUpdate(priv("/events"), ctx);
  assert.equal(tg.calls.length, 1);
  assert.equal(tg.calls[0].body.chat_id, 1);
  assert.equal(tg.calls[0].body.parse_mode, "HTML");
  assert.match(tg.calls[0].body.text, /Good/);
  for (let i = 0; i < 12; i++) await handleUpdate(priv("/events"), ctx);
  assert.equal(tg.calls.length, RATE_LIMIT_PER_MINUTE); // silently dropped above 10
});
test("bot: buttons edit the same message; help has the three buttons", { skip }, async () => {
  await reset();
  await ev({ title: "Dom", day: 20, hh: 11 });
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  await handleUpdate({ callback_query: { id: "c", from: { id: 3 }, data: "q:parma:tomorrow", message: { chat: { id: 3 }, message_id: 55 } } }, ctx);
  const edit = tg.calls.find((c) => c.method === "editMessageText")!;
  assert.equal(edit.body.message_id, 55);
  assert.match(edit.body.text, /Завтра в Парме/);
  assert.match(edit.body.text, /Dom/);
  assert.equal(edit.body.reply_markup.inline_keyboard[0].length, 3);
  tg.calls.length = 0;
  await handleUpdate(priv("привет"), ctx);
  assert.equal(tg.calls[0].method, "sendMessage");
  assert.deepEqual(tg.calls[0].body.reply_markup.inline_keyboard[0].map((b: any) => b.text), ["Сегодня", "Завтра", "Выходные"]);
});
test("bot: groups only react to commands and mentions; bots and channels are ignored", { skip }, async () => {
  await reset();
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  const grp = (text: string, extra: any = {}, from: any = { id: 8 }) => ({ message: { chat: { id: -100, type: "supergroup" }, from, text, ...extra } });
  await handleUpdate(grp("какие события завтра"), ctx);
  await handleUpdate(grp("всем привет"), ctx);
  await handleUpdate(grp("/events", {}, { id: 9, is_bot: true }), ctx);
  await handleUpdate(grp("/events", { sender_chat: { id: -5 } }), ctx);
  await handleUpdate({ message: { chat: { id: -7, type: "channel" }, from: { id: 8 }, text: "/events" } }, ctx);
  assert.equal(tg.calls.length, 0);
  await handleUpdate(grp("/events"), ctx);
  await handleUpdate(grp("@cisprgobot что делать завтра"), ctx);
  assert.equal(tg.calls.length, 2);
});
test("admin commands stay admin-only and private-only", { skip }, async () => {
  await reset();
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENV, f: tg.f, now: NOW };
  await handleUpdate(priv("/sources", 1), ctx); // a stranger
  assert.ok(!tg.calls.some((c) => /Teatro|источник/i.test(c.body.text) && !/Показываю/.test(c.body.text)));
  assert.match(tg.calls[0].body.text, /Показываю события/); // gets the public help instead
  tg.calls.length = 0;
  await handleUpdate({ message: { chat: { id: -100, type: "supergroup" }, from: { id: 777 }, text: "/sources" } }, ctx); // admin, but in a group
  assert.equal(tg.calls.length, 0);
  await handleUpdate(priv("/sources", 777), ctx); // admin in private
  assert.equal(tg.calls.length, 1);
  assert.match(tg.calls[0].body.text, /Источников нет|<b>/);
});
