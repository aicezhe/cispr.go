/* eslint-disable @typescript-eslint/no-explicit-any */
// The /events flow: city -> day -> type -> result in one edited message, back navigation, shortcuts, saved city, free text.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { FLOW_DAYS_AHEAD, calendarScreen, getPrefCity, screenFor, STALE } from "./flow.ts";
import { parseEventsQuery, parseType } from "./query.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
let src: any;
before(async () => {
  if (skip) return;
  h = await makeDb();
  for (const t of ["activity_cafe", "activity_walk", "activity_board_games"]) await h.db.query(`CREATE TABLE ${t} (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)`);
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });

const NOW = romeLocal(2026, 12, 19, 10, 0); // Saturday
const TODAY = "2026-12-19";
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };

// A fake Telegram that numbers the messages it sends.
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
  let tick = 0; // every interaction is 20 s later: the 10-a-minute rate limit is tested in answer.test.ts, not here
  const clock = () => new Date(NOW.getTime() + 20_000 * tick++);
  const ctx = (now: Date) => ({ db: h.db, env: ENV, f, now });
  const carrier = () => {
    const c = [...calls].reverse().find((x) => (x.method === "sendMessage" || x.method === "editMessageText") && x.body.reply_markup);
    return c ? (c.method === "sendMessage" ? c.ret! : c.body.message_id) : null;
  };
  const buttons = () => {
    const c = [...calls].reverse().find((x) => (x.method === "sendMessage" || x.method === "editMessageText") && x.body.reply_markup);
    return c ? (c.body.reply_markup.inline_keyboard.flat() as any[]) : [];
  };
  const text = () => [...calls].reverse().find((x) => x.method === "sendMessage" || x.method === "editMessageText")!.body.text as string;
  return {
    calls, buttons, text, carrier, f, clock,
    say: (t: string, now = clock()) => handleUpdate({ message: { chat: { id: userId, type: "private" }, from: { id: userId }, text: t } } as any, ctx(now)),
    press: (data: string, now = clock(), mid = carrier()) => handleUpdate({ callback_query: { id: "cb", from: { id: userId }, data, message: { chat: { id: userId }, message_id: mid } } } as any, ctx(now)),
    labels: () => buttons().map((b) => b.text as string),
    data: () => buttons().map((b) => b.callback_data as string).filter(Boolean),
    answered: () => calls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.body.text as string | undefined),
  };
}
async function reset() {
  await h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state; DELETE FROM bot_user_prefs; DELETE FROM meetups; DELETE FROM meetup_participants; DELETE FROM activity_cafe");
  src = await addSource(h.db, { name: "A", domain: "a.example" });
}
let n = 0;
async function ev(o: { title: string; day?: number; hh?: number; cat?: string; city?: string; month?: number }) {
  await h.db.query(
    `INSERT INTO events (city, title, start_at, place_name, category, fingerprint, primary_source_id, status, price_type, url)
     VALUES ($1,$2,$3,'Teatro Regio',$4,$5,$6,'ok','free','https://e.example/x')`,
    [o.city ?? "parma", o.title, romeLocal(2026, o.month ?? 12, o.day ?? 19, o.hh ?? 20, 0), o.cat ?? "music", `fl${++n}`, src.id],
  );
}

test("full path: city -> day -> type -> result, all in one edited message", { skip }, async () => {
  await reset();
  await ev({ title: "Concerto", cat: "music" });
  await ev({ title: "Film serale", cat: "cinema", hh: 21 });
  const b = bot();
  await b.say("/events");
  const first = b.calls[0];
  assert.equal(first.method, "sendMessage");
  assert.match(first.body.text, /В каком городе/);
  assert.deepEqual(b.labels(), ["Парма", "Милан", "Болонья"]); // asked, nothing selected
  const mid = b.carrier()!;
  await b.press("f:c:parma");
  assert.match(b.text(), /Парма\. Какой день\?/);
  assert.deepEqual(b.labels(), ["Сегодня", "Завтра", "На неделю", "Задать дату", "‹ Другой город"]);
  await b.press("f:d:today");
  assert.match(b.text(), /Что ищем\?/);
  assert.deepEqual(b.labels().slice(0, 4), ["Все", "Кафе", "Театр и музеи", "Прогулка"]);
  assert.equal(b.labels().length, 1 + 7 + 1);
  await b.press("f:t:all");
  assert.match(b.text(), /^🗓 <b>Сегодня в Парме<\/b>/);
  assert.match(b.text(), /Concerto/);
  assert.match(b.text(), /Film serale/);
  assert.deepEqual(b.labels().slice(0, 3), ["Другой день", "Другой тип", "Другой город"]);
  assert.ok(b.labels().includes("Найти компанию"));
  // everything after the first message was an EDIT of that same message
  assert.equal(b.calls.filter((c) => c.method === "sendMessage").length, 1);
  assert.ok(b.calls.filter((c) => c.method === "editMessageText").every((c) => c.body.message_id === mid));
  // a type narrows the result
  await b.press("f:b:t");
  await b.press("f:t:cinema");
  assert.match(b.text(), /Film serale/);
  assert.doesNotMatch(b.text(), /Concerto/);
  assert.match(b.text(), /Сегодня в Парме · Кино/);
});

test("back keeps the other choices: day / type / city", { skip }, async () => {
  await reset();
  await ev({ title: "Concerto" });
  await ev({ title: "Milano show", city: "milano" });
  const b = bot();
  await b.say("/events");
  await b.press("f:c:parma"); await b.press("f:d:today"); await b.press("f:t:all");
  await b.press("f:b:d"); // other day: the type stays, so after picking a day we land on the result
  assert.match(b.text(), /Какой день\?/);
  await b.press("f:d:tomorrow");
  assert.match(b.text(), /^🗓 <b>Завтра в Парме<\/b>|На завтра в Парме событий в базе нет/);
  await b.press("f:b:c"); // other city: day + type stay
  assert.match(b.text(), /В каком городе/);
  await b.press("f:c:milano");
  assert.match(b.text(), /завтра в Милане|Завтра в Милане/i);
  await b.press("f:d:cal"); // not valid here (day is set): ignored, still the result
  assert.match(b.text(), /Милане/);
  await b.press("f:b:t"); // other type: city + day stay
  assert.match(b.text(), /Милан\. Что ищем\?/);
  await b.press("f:t:club");
  assert.match(b.text(), /Милане/);
});

test("saved city only reorders the city buttons; nothing is auto-selected; /forget deletes it", { skip }, async () => {
  await reset();
  const b = bot(5);
  await b.say("/events");
  assert.deepEqual(b.labels(), ["Парма", "Милан", "Болонья"]);
  await b.press("f:c:milano");
  assert.equal(await getPrefCity(h.db, 5), "milano");
  await b.say("/events");
  assert.deepEqual(b.labels(), ["Милан", "Парма", "Болонья"]); // last used first
  assert.match(b.text(), /В каком городе/); // still asked
  await b.press("f:c:bologna");
  await b.say("/events");
  assert.deepEqual(b.labels(), ["Болонья", "Парма", "Милан"]);
  await b.say("/forget");
  assert.equal(await getPrefCity(h.db, 5), null);
  assert.match(b.text(), /удалён/);
  await b.say("/events");
  assert.deepEqual(b.labels(), ["Парма", "Милан", "Болонья"]);
  assert.equal((await h.db.query("SELECT count(*)::int n FROM bot_user_prefs")).rows[0].n, 0);
});

test("shortcuts /today /tomorrow /weekend: city asked, then straight to the type step", { skip }, async () => {
  await reset();
  await ev({ title: "Domenica", day: 20 });
  for (const [cmd, word] of [["/today", "Сегодня"], ["/tomorrow", "Завтра"], ["/weekend", "Выходные"]]) {
    const b = bot();
    await b.say(cmd);
    assert.match(b.text(), /В каком городе/, cmd);
    await b.press("f:c:parma");
    assert.match(b.text(), /Что ищем\?/, `${cmd}: day is preselected, so the day step is skipped`);
    await b.press("f:t:all");
    assert.match(b.text(), new RegExp(`${word} в Парме|На ${word.toLowerCase().replace("сегодня", "сегодня").replace("выходные", "выходные")}`), cmd);
  }
  // a shortcut with a city: straight to the type step
  const b = bot();
  await b.say("/weekend милан");
  assert.match(b.text(), /Милан\. Что ищем\?/);
});

test("date picker: today..today+60 only, month arrows stop at the bounds, a chosen date shows that day", { skip }, async () => {
  await reset();
  await ev({ title: "Capodanno", day: 31 });
  const b = bot();
  await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:cal");
  assert.match(b.text(), /Выберите дату/);
  const days = b.data().filter((d) => /^f:d:\d{4}/.test(d)).map((d) => d.slice(4));
  assert.equal(days[0], "2026-12-19");
  assert.ok(days.every((d) => d >= TODAY && d <= "2027-02-17"));
  assert.ok(!days.includes("2026-12-18"));
  assert.ok(b.labels().includes("Пн") && b.labels().includes("Вс"));
  assert.ok(!b.data().includes("f:m:2026-11"), "no previous month before the current one");
  await b.press("f:m:2027-01");
  await b.press("f:m:2027-02");
  const feb = b.data().filter((d) => /^f:d:\d{4}/.test(d)).map((d) => d.slice(4));
  assert.equal(feb.at(-1), "2027-02-17"); // today + 60
  assert.ok(!b.data().includes("f:m:2027-03"), "no month after the last allowed day");
  await b.press("f:m:2027-03"); // forged: ignored
  assert.match(b.text(), /Выберите дату/);
  await b.press("f:d:2027-02-18"); // forged day beyond the bound
  assert.ok(b.answered().includes("Эта дата недоступна"));
  await b.press("f:d:2026-12-18"); // forged past day
  assert.match(b.text(), /Выберите дату/);
  await b.press("f:m:2026-12");
  await b.press("f:d:2026-12-31");
  assert.match(b.text(), /Что ищем\?/);
  await b.press("f:t:all");
  assert.match(b.text(), /31 декабря в Парме/);
  assert.match(b.text(), /Capodanno/);
  // back from the calendar
  await b.press("f:b:d");
  assert.match(b.text(), /Какой день/);
  await b.press("f:d:cal");
  await b.press("f:b:d");
  assert.match(b.text(), /Какой день/);
  // pure calendar helper checks
  assert.equal(FLOW_DAYS_AHEAD, 60);
  assert.ok(calendarScreen("2026-12", TODAY).buttons.flat().filter((x) => x.callback_data?.startsWith("f:d:")).length === 13); // 19..31
});

test("«На неделю»: 7 days grouped by day, empty days left out", { skip }, async () => {
  await reset();
  await ev({ title: "Sabato", day: 19 });
  await ev({ title: "Martedi", day: 22 });
  await ev({ title: "Fuori", day: 28 }); // beyond 7 days
  const b = bot();
  await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:week"); await b.press("f:t:all");
  const t = b.text();
  assert.match(t, /Неделя в Парме/);
  assert.match(t, /<b>сб, 19 декабря<\/b>/);
  assert.match(t, /<b>вт, 22 декабря<\/b>/);
  assert.doesNotMatch(t, /21 декабря/);
  assert.doesNotMatch(t, /Fuori/);
  assert.ok(t.indexOf("Sabato") < t.indexOf("Martedi"));
});

test("empty result: honest message, [Предложить место] starts /suggest", { skip }, async () => {
  await reset();
  const b = bot();
  await b.say("/events"); await b.press("f:c:bologna"); await b.press("f:d:tomorrow"); await b.press("f:t:sport");
  assert.match(b.text(), /На завтра в Болонье \(спорт\) событий в базе нет\./);
  assert.ok(b.labels().includes("Предложить место"));
  assert.ok(b.data().includes("f:sg"));
  await b.press("f:sg");
  const sg = b.calls.filter((c) => c.method === "sendMessage").at(-1)!;
  assert.match(sg.body.text, /Предложить место/); // the /suggest form: the city picked a moment ago is the default, so it starts at the type step
  assert.ok(sg.body.reply_markup.inline_keyboard.flat().some((x: any) => x.callback_data === "sg:t:cafe"));
});

test("cafe / walk / board games: meetups of the app instead of events (Parma); honest when there are none", { skip }, async () => {
  await reset();
  await ev({ title: "Concerto", cat: "other" }); // category other must NOT show under «Кафе»
  const place = (await h.db.query("INSERT INTO activity_cafe (name) VALUES ('кафе Pascucci') RETURNING id")).rows[0].id;
  const m = (await h.db.query("INSERT INTO meetups (activity_type, activity_id, title, scheduled_at, max_people) VALUES ('cafe', $1, NULL, $2, 4) RETURNING id", [place, romeLocal(2026, 12, 19, 18, 30)])).rows[0].id;
  await h.db.query("INSERT INTO meetup_participants VALUES ($1, 'joined')", [m]);
  const b = bot();
  await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:today"); await b.press("f:t:cafe");
  assert.match(b.text(), /Сегодня в Парме · Кафе/);
  assert.match(b.text(), /Событий в афише нет, но есть встречи от участников/);
  assert.match(b.text(), /18:30 · <a href="https:\/\/t\.me\/cisprgobot\/go\?startapp=meetup_/);
  assert.match(b.text(), /Идём в кафе/);
  assert.match(b.text(), /Место встречи: кафе Pascucci · 1 из 4/);
  assert.doesNotMatch(b.text(), /Concerto/);
  // other city: meetups are Parma-only
  await b.press("f:b:c"); await b.press("f:c:milano");
  assert.match(b.text(), /В Милане \(кафе\) событий в базе нет|в Милане \(кафе\)/);
  // a type without meetups today
  await b.press("f:b:d"); await b.press("f:d:tomorrow");
  assert.match(b.text(), /событий в базе нет/);
});

test("stale callbacks: unknown message, expired state, wrong message id, old q: buttons", { skip }, async () => {
  await reset();
  const b = bot();
  await b.say("/events");
  const mid = b.carrier()!;
  await b.press("f:c:parma", NOW, 99999); // a message the bot never made a menu for
  assert.equal(b.answered().at(-1), STALE);
  assert.equal(STALE, "Меню устарело, нажми /events");
  const before = b.calls.length;
  await b.press("f:c:parma", new Date(NOW.getTime() + 40 * 60_000), mid); // expired
  assert.equal(b.answered().at(-1), STALE);
  assert.equal(b.calls.slice(before).filter((c) => c.method === "editMessageText").length, 0, "nothing is edited for a stale button");
  await b.press("q:parma:today");
  assert.equal(b.answered().at(-1), STALE);
  // still alive inside the window, and a double click is harmless
  await b.press("f:c:parma", NOW, mid);
  await b.press("f:c:parma", NOW, mid);
  assert.match(b.text(), /Какой день/);
  // forged data does nothing
  await b.press("f:c:atlantis");
  await b.press("f:t:bowling");
  await b.press("f:zzz");
  assert.match(b.text(), /Какой день/);
});

test("every button of every screen has callback data under 64 bytes", { skip }, async () => {
  const all: any[] = [];
  const st = (o: object) => ({ city: null, day: null, type: null, cal: null, at: 0, ...o }) as any;
  for (const pref of [null, "parma", "milano", "bologna"] as const) all.push(...screenFor(st({}), pref as any, TODAY).buttons.flat());
  all.push(...screenFor(st({ city: "parma" }), null, TODAY).buttons.flat());
  all.push(...screenFor(st({ city: "parma", day: { kind: "week", dates: [] } }), null, TODAY).buttons.flat());
  for (const month of ["2026-12", "2027-01", "2027-02"]) all.push(...calendarScreen(month, TODAY).buttons.flat());
  assert.ok(all.length > 60);
  for (const b of all) if (b.callback_data !== undefined) assert.ok(Buffer.byteLength(b.callback_data) < 64, b.callback_data);
  // results too (empty result has the most buttons)
  await reset();
  const b = bot();
  await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:today"); await b.press("f:t:club");
  for (const d of b.data()) assert.ok(Buffer.byteLength(d) < 64, d);
});

// ---- free text
const ctx = { chatType: "private" as const, botUsername: "cisprgobot", today: TODAY };
test("free text: what the parser finds is kept; the flow starts at the first missing step", { skip }, async () => {
  await reset();
  await ev({ title: "Domani sera", day: 20 });
  // city + day found -> result at once (type = Все)
  let b = bot();
  await b.say("какие события в Парме завтра");
  assert.match(b.text(), /^🗓 <b>Завтра в Парме<\/b>/);
  assert.match(b.text(), /Domani sera/);
  // nothing found -> city step; day only -> city step, then (type = Все) result
  b = bot();
  await b.say("что делать завтра");
  assert.match(b.text(), /В каком городе/);
  await b.press("f:c:parma");
  assert.match(b.text(), /Завтра в Парме/);
  // city only -> day step
  b = bot();
  await b.say("/events милан");
  assert.match(b.text(), /Милан\. Какой день\?/);
  // city + type, no day -> day step, type kept
  b = bot();
  await b.say("куда сходить в Парме в кино");
  assert.match(b.text(), /Какой день\?/);
  await b.press("f:d:today");
  assert.match(b.text(), /Сегодня в Парме · Кино|На сегодня в Парме \(кино\)/);
  // /events with city and date -> result
  b = bot();
  await b.say("/events parma 21.12");
  assert.match(b.text(), /21 декабря в Парме/);
  // parser unit checks
  assert.deepEqual(parseEventsQuery("/events", ctx), { city: null, day: null, type: null });
  assert.deepEqual(parseEventsQuery("/events милан", ctx), { city: "milano", day: null, type: null });
  assert.equal((parseEventsQuery("/today", ctx) as any).type, null);
  assert.equal((parseEventsQuery("какие события на неделю в болонье", ctx) as any).day.kind, "week");
  assert.equal(parseType("где поиграть в настолки"), "board_games");
  assert.equal(parseType("в театр или музей"), "theater");
  assert.equal(parseType("привет"), null);
  assert.equal(parseEventsQuery("привет", ctx), null);
});

test("groups: free text needs a mention; the flow runs there too (menu state belongs to the message)", { skip }, async () => {
  await reset();
  const b = bot(9);
  const g = (t: string) => handleUpdate({ message: { chat: { id: -500, type: "supergroup" }, from: { id: 9 }, text: t } } as any, { db: h.db, env: ENV, f: b.f, now: b.clock() });
  await g("какие события завтра"); // no mention
  await g("/events"); // a command works
  assert.equal(b.calls.length, 1);
  assert.match(b.text(), /В каком городе/);
  assert.equal(b.calls[0].body.chat_id, -500);
  await g("@cisprgobot что делать в Парме завтра"); // a mention with city + day -> result
  assert.equal(b.calls.length, 2);
  assert.match(b.text(), /Завтра в Парме|На завтра в Парме/);
});
