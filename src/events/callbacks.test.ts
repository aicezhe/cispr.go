/* eslint-disable @typescript-eslint/no-explicit-any */
// Every button of the /events flow, pressed for real: city x day x type. Uses the callback_data the keyboard code builds.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
  for (const t of ["activity_cafe", "activity_walk", "activity_board_games"]) await h.db.query(`CREATE TABLE ${t} (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)`);
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });

const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const CITIES = ["parma", "milano", "bologna"];
const CATS = ["theater", "music", "cinema", "exhibition", "market", "sport", "club", "family", "other"];

let uid = 1000;
function bot(reject?: (method: string, body: any) => Response | null) {
  const id = ++uid; // a fresh user per bot: the 10-a-minute rate limit is tested elsewhere
  const calls: { method: string; body: any; ret?: number }[] = [];
  let next = 100;
  const fake = (async (url: string, init: any) => {
    const method = String(url).split("/").pop()!;
    const body = JSON.parse(init.body);
    const ret = method === "sendMessage" ? next++ : undefined;
    calls.push({ method, body, ret });
    const bad = reject?.(method, body);
    if (bad) return bad;
    return new Response(JSON.stringify({ ok: true, result: { message_id: ret ?? body.message_id } }));
  }) as unknown as typeof fetch;
  let tick = 0;
  const ctx = () => ({ db: h.db, env: ENV, f: fake, now: new Date(NOW.getTime() + 20_000 * tick++) });
  const last = () => [...calls].reverse().find((x) => (x.method === "sendMessage" || x.method === "editMessageText") && x.body.reply_markup);
  return {
    calls,
    say: (t: string) => handleUpdate({ message: { chat: { id, type: "private" }, from: { id }, text: t } } as any, ctx()),
    press: (data: string) => handleUpdate({ callback_query: { id: "cb", from: { id }, data, message: { chat: { id }, message_id: last()!.method === "sendMessage" ? last()!.ret! : last()!.body.message_id } } } as any, ctx()),
    buttons: () => (last()?.body.reply_markup.inline_keyboard.flat() ?? []) as { text: string; callback_data?: string }[],
    edits: () => calls.filter((c) => c.method === "editMessageText" || c.method === "sendMessage"),
    acks: () => calls.filter((c) => c.method === "answerCallbackQuery"),
  };
}
async function seed() {
  await h.db.query("TRUNCATE event_sources CASCADE; DELETE FROM app_state; DELETE FROM bot_user_prefs");
  const src = await addSource(h.db, { name: "A", domain: "a.example" });
  let n = 0;
  for (const city of CITIES) for (const cat of CATS) for (const day of [19, 20]) {
    const multi = cat === "exhibition";
    await h.db.query(
      `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, category, fingerprint, primary_source_id, status, price_type, url)
       VALUES ($1,$2,$3,$4,$5,'Place',$6,$7,$8,'ok','free',NULL)`,
      [city, `${cat} ${day}`, romeLocal(2026, 12, day, multi ? 0 : 20, 0), multi ? romeLocal(2027, 2, 1, 23, 59) : null, multi, cat, `cb${++n}`, src.id],
    );
  }
}

for (const withData of [true, false]) {
  test(`every type button for every city and day answers (${withData ? "with events" : "empty database"})`, { skip }, async () => {
    await seed();
    if (!withData) await h.db.query("DELETE FROM events");
    for (const city of CITIES) for (const day of ["today", "tomorrow", "weekend", "week"]) {
      const probe = bot();
      await probe.say("/events");
      await probe.press(`f:c:${city}`);
      await probe.press(`f:d:${day}`);
      const typeButtons = probe.buttons().map((b) => b.callback_data!).filter((d) => d.startsWith("f:t:"));
      assert.ok(typeButtons.length >= 8, "Все + 7 types");
      for (const data of typeButtons) {
        const b = bot();
        await b.say("/events");
        await b.press(`f:c:${city}`);
        await b.press(`f:d:${day}`);
        const before = b.calls.length;
        await b.press(data);
        const mine = b.calls.slice(before);
        const tag = `${city}/${day}/${data}`;
        assert.ok(mine.some((c) => c.method === "answerCallbackQuery"), `${tag}: no answerCallbackQuery`);
        const out = mine.filter((c) => c.method === "editMessageText" || c.method === "sendMessage");
        assert.ok(out.length > 0 && out.every((c) => String(c.body.text).trim().length > 0), `${tag}: no reply`);
        assert.ok(!/Что-то пошло не так/.test(out.map((c) => c.body.text).join("")), `${tag}: error screen`);
      }
    }
  });
}

// ---- every button the flow can show, reached by real presses ----------------------------------------------------------
test("all keyboard buttons (cities, days, calendar, types, results, back) are handled, < 64 bytes, and answer with a reply", { skip }, async () => {
  await seed();
  type Node = { path: string[] };
  const seen = new Set<string>();
  const queue: Node[] = [{ path: [] }];
  let pressed = 0;
  const replay = async (path: string[]) => {
    const b = bot();
    await b.say("/events");
    for (const d of path) await b.press(d);
    return b;
  };
  while (queue.length) {
    const { path } = queue.shift()!;
    const screen = await replay(path);
    const buttons = screen.buttons().filter((x) => x.callback_data);
    const sample = new Set<string>();
    for (const btn of buttons) {
      const d = btn.callback_data!;
      assert.ok(Buffer.byteLength(d) < 64, `callback_data too long: ${d}`);
      const dayCell = /^f:d:\d{4}-\d{2}-\d{2}$/.test(d);
      if (dayCell) { const k = Number(d.slice(-2)); if (k % 9 !== 0) continue; } // calendar: every 9th day is enough
      const key = `${path.join(">")}>${d}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sample.add(d);
    }
    for (const d of sample) {
      const b = await replay(path);
      const before = b.calls.length;
      await b.press(d);
      pressed++;
      const mine = b.calls.slice(before);
      const tag = `${path.join(">")} > ${d}`;
      assert.ok(mine.some((c) => c.method === "answerCallbackQuery"), `${tag}: not answered`);
      const out = mine.filter((c) => c.method === "editMessageText" || c.method === "sendMessage");
      const toast = mine.some((c) => c.method === "answerCallbackQuery" && c.body.text);
      assert.ok((out.length > 0 && out.every((c) => String(c.body.text).trim())) || toast || d === "f:x", `${tag}: no reply`);
      assert.ok(!out.some((c) => /Что-то пошло не так/.test(String(c.body.text))), `${tag}: error screen`);
      const isNav = /^f:(x|sg)/.test(d);
      if (!isNav && path.length < 4 && out.some((c) => c.body.reply_markup)) queue.push({ path: [...path, d] });
    }
  }
  assert.ok(pressed > 100, `only ${pressed} buttons pressed`);
});

// ---- the guard ------------------------------------------------------------------------------------------------------
async function withLog<T>(fn: () => Promise<T>) {
  const lines: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  try { await fn(); } finally { console.error = orig; }
  return lines;
}

test("guard: a handler that throws still answers the callback, logs handler + callback_data, and edits the message to the error screen with [Назад]", { skip }, async () => {
  await seed();
  const b = bot();
  await b.say("/events");
  await b.press("f:c:parma");
  await b.press("f:d:today");
  const real = h.db.query;
  const logs = await withLog(async () => {
    h.db.query = (async (t: string, p?: unknown[]) => { if (/FROM events e/.test(t)) throw Object.assign(new Error("boom 123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAA"), { code: "XX000" }); return real.call(h.db, t, p); }) as any;
    try { await b.press("f:t:theater"); } finally { h.db.query = real; }
  });
  const acks = b.acks();
  assert.ok(acks.length >= 1);
  const last = b.edits().at(-1)!;
  assert.equal(last.body.text, "Что-то пошло не так, попробуй ещё раз: /events");
  assert.deepEqual(last.body.reply_markup.inline_keyboard[0][0], { text: "Назад", callback_data: "f:new" });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /handler=flow data="f:t:theater" failed: boom/);
  assert.ok(!/AAAAAAAA/.test(logs[0]), "token-like text is scrubbed");
  await b.press("f:new"); // [Назад] works
  assert.match(String(b.edits().at(-1)!.body.text), /В каком городе/);
});

test("guard: a failing command gets the same answer, and is logged with the command name", { skip }, async () => {
  await seed();
  const b = bot();
  const real = h.db.query;
  const logs = await withLog(async () => {
    h.db.query = (async () => { throw new Error("db down"); }) as any;
    try { await b.say("/events"); } finally { h.db.query = real; }
  });
  assert.equal(b.edits().at(-1)!.body.text, "Что-то пошло не так, попробуй ещё раз: /events");
  assert.match(logs[0], /message handler=\/events data="\/events" failed: db down/);
});

test("migrations missing (0008 / 0006): the log names the missing column or table, the user is not left in silence", { skip }, async () => {
  const old = await makeDb();
  try {
    const src = await addSource(old.db, { name: "A", domain: "a.example" });
    await old.db.query(`INSERT INTO events (city, title, start_at, place_name, category, fingerprint, primary_source_id, status, price_type) VALUES ('parma','T',$1,'P','theater','x1',$2,'ok','free')`, [romeLocal(2026, 12, 19, 20, 0), src.id]);
    for (const t of ["activity_cafe", "activity_walk", "activity_board_games"]) await old.db.query(`CREATE TABLE ${t} (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)`);
    await old.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
    await old.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
    await old.db.query("ALTER TABLE events DROP COLUMN price_reduced"); // as if 0008 was never applied
    const saved = h; h = old;
    try {
      const results: Record<string, string> = {};
      const logs = await withLog(async () => {
        for (const t of ["all", "theater", "cinema", "sport", "club", "cafe", "walk", "board_games"]) {
          const b = bot();
          await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:today");
          await b.press(`f:t:${t}`);
          results[t] = String(b.edits().at(-1)!.body.text);
        }
      });
      // every type that reads the events table fails loudly, with the column name in the log; the meetup types still answer
      assert.ok(logs.length >= 5);
      assert.ok(logs.every((l) => /database schema is behind the code \(column e\.price_reduced does not exist\)\. Apply migrations: npm run db:migrate/.test(l)), logs[0]);
      for (const t of ["all", "theater", "cinema", "sport", "club"]) assert.match(results[t], /Что-то пошло не так/, t);
      for (const t of ["cafe", "walk", "board_games"]) assert.doesNotMatch(results[t], /Что-то пошло не так/, t);
      // 0006 missing: the table name is in the log
      await old.db.query("DROP TABLE bot_user_prefs");
      const b = bot();
      const logs2 = await withLog(async () => { await b.say("/events"); await b.press("f:c:parma"); });
      assert.ok(logs2.some((l) => /relation "bot_user_prefs" does not exist/.test(l) && /npm run db:migrate/.test(l)), logs2.join("|"));
    } finally { h = saved; }
  } finally { await old.drop(); }
});

// ---- Telegram refusing the answer --------------------------------------------------------------------------------------
import { splitLines, TG_LIMIT } from "./format.ts";
test("Telegram rejects the formatted result: the reason is logged and the answer arrives as plain text", { skip }, async () => {
  await seed();
  const b = bot((method, body) =>
    (method === "editMessageText" || method === "sendMessage") && body.parse_mode === "HTML" && /Place/.test(body.text)
      ? new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: can't parse entities: Unsupported start tag" }))
      : null);
  const seen = b.calls;
  await b.say("/events"); await b.press("f:c:parma"); await b.press("f:d:today");
  const logs = await withLog(async () => { await b.press("f:t:theater"); });
  assert.ok(logs.some((l) => /editMessageText rejected by Telegram \(400\): Bad Request: can't parse entities/.test(l)), logs.join("|"));
  const plain = seen.filter((x) => x.method === "editMessageText" && x.body.parse_mode === undefined).at(-1);
  assert.ok(plain, "a plain-text retry was made");
  assert.match(plain.body.text, /Place/);
  assert.ok(!/<b>|<a /.test(plain.body.text));
});

test("a single very long «Ещё» line never exceeds Telegram's limit", () => {
  const items = Array.from({ length: 400 }, (_, i) => `<a href="https://e.example/${i}">Evento numero ${i}</a>`);
  const parts = splitLines(["head", `Ещё: ${items.join(", ")}`]);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= TG_LIMIT, String(p.length));
  assert.ok(parts.join("\n").includes("Evento numero 399</a>"));
});
