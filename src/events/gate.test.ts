/* eslint-disable @typescript-eslint/no-explicit-any */
// Channel gate: membership statuses, admin exemption, gate off / start time, cache, fail-open + admin notice, the bot flow, groups,
// the Mini App contract (403 + code, initData checks) and digests being untouched.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { runDigest } from "./digest.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { ADMIN_NOTICE_MS, CACHE_MS, GATE_CHECK_DATA, checkMember, gateButtons, gateConfig, resetGateCache, statusAllows } from "../gate/gate.ts";
import { validateInitData } from "../gate/initData.ts";
import { handle, HttpError } from "../server/http.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
});
after(async () => { if (h) await h.drop(); });
beforeEach(() => resetGateCache());

const T0 = new Date("2026-12-20T10:00:00Z");
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local", GATE_CHANNEL: "@aicezhe" };

type Member = { status: string; is_member?: boolean } | { error: string; code?: number };
function fakeTg(members: Record<number, Member>) {
  const calls: { method: string; body: any }[] = [];
  let mid = 100;
  const f = (async (url: string, init: any) => {
    const method = String(url).split("/").pop()!;
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    if (method === "getChatMember") {
      const m = members[body.user_id] ?? { status: "left" };
      if ("error" in m) return new Response(JSON.stringify({ ok: false, error_code: m.code ?? 400, description: m.error }));
      return new Response(JSON.stringify({ ok: true, result: m }));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: method === "sendMessage" ? mid++ : body.message_id } }));
  }) as unknown as typeof fetch;
  const n = (m: string) => calls.filter((c) => c.method === m).length;
  return { f, calls, n, sent: () => calls.filter((c) => c.method === "sendMessage") };
}
const dm = (id: number, text: string) => ({ message: { chat: { id, type: "private" }, from: { id }, text, message_id: 1 } });
const press = (id: number, data: string, chat = id) => ({ callback_query: { id: "cb", from: { id }, data, message: { chat: { id: chat }, message_id: 50 } } });

// ---------------------------------------------------------------- pure
test("statuses: member / administrator / creator / restricted with is_member are in; left, kicked, restricted without membership are out", () => {
  for (const status of ["member", "administrator", "creator"]) assert.equal(statusAllows({ status }), true, status);
  assert.equal(statusAllows({ status: "restricted", is_member: true }), true);
  assert.equal(statusAllows({ status: "restricted", is_member: false }), false);
  assert.equal(statusAllows({ status: "restricted" }), false);
  for (const status of ["left", "kicked"]) assert.equal(statusAllows({ status }), false, status);
  assert.equal(statusAllows(undefined), false);
});

test("config: off without GATE_CHANNEL; the link defaults to t.me/<name>; GATE_CHANNEL_URL wins", () => {
  assert.equal(gateConfig({}), null);
  assert.equal(gateConfig({ GATE_CHANNEL: "  " }), null);
  assert.deepEqual(gateConfig({ GATE_CHANNEL: "@aicezhe" }), { channel: "@aicezhe", url: "https://t.me/aicezhe" });
  assert.deepEqual(gateConfig({ GATE_CHANNEL: "aicezhe" }), { channel: "@aicezhe", url: "https://t.me/aicezhe" });
  assert.equal(gateConfig({ GATE_CHANNEL: "@aicezhe", GATE_CHANNEL_URL: "https://t.me/+abc" })!.url, "https://t.me/+abc");
  const b = gateButtons(gateConfig({ GATE_CHANNEL: "@aicezhe" })!)[0];
  assert.equal(b[0].url, "https://t.me/aicezhe");
  assert.equal(b[1].callback_data, GATE_CHECK_DATA);
  assert.ok(Buffer.byteLength(GATE_CHECK_DATA) < 64);
});

test("GATE_START_AT: before the start time the gate is off, at and after it the gate is on; empty = on; a typo = off", () => {
  const env = { GATE_CHANNEL: "@aicezhe", GATE_START_AT: "2027-01-10T00:00:00+01:00" };
  assert.equal(gateConfig(env, new Date("2027-01-09T22:59:59Z")), null);
  assert.ok(gateConfig(env, new Date("2027-01-09T23:00:00Z")), "exactly at the start (00:00 in Rome)");
  assert.ok(gateConfig(env, new Date("2027-02-01T00:00:00Z")));
  assert.ok(gateConfig({ GATE_CHANNEL: "@aicezhe", GATE_START_AT: "" }, T0));
  assert.equal(gateConfig({ GATE_CHANNEL: "@aicezhe", GATE_START_AT: "next monday" }, T0), null);
  assert.equal(gateConfig({ GATE_START_AT: "2020-01-01T00:00:00Z" }, T0), null, "no channel: off whatever the start time");
});

// ---------------------------------------------------------------- checkMember
test("checkMember: statuses, «user not found», admin exemption, gate off", { skip }, async () => {
  const t = fakeTg({ 1: { status: "member" }, 2: { status: "left" }, 3: { status: "kicked" }, 4: { status: "restricted", is_member: true }, 5: { status: "restricted", is_member: false }, 6: { error: "Bad Request: user not found" } });
  const d = { env: ENV, f: t.f, db: h.db, now: T0 };
  const got: string[] = [];
  for (const id of [1, 2, 3, 4, 5, 6]) got.push(await checkMember(d, id));
  assert.deepEqual(got, ["ok", "no", "no", "ok", "no", "no"]);
  const before = t.n("getChatMember");
  assert.equal(await checkMember(d, 777), "ok", "the admin is never checked");
  assert.equal(t.n("getChatMember"), before);
  const off = fakeTg({});
  assert.equal(await checkMember({ env: { ...ENV, GATE_CHANNEL: "" }, f: off.f, db: h.db, now: T0 }, 2), "ok");
  assert.equal(off.n("getChatMember"), 0, "gate off: Telegram is not called");
  const early = fakeTg({});
  assert.equal(await checkMember({ env: { ...ENV, GATE_START_AT: "2027-01-10T00:00:00+01:00" }, f: early.f, db: h.db, now: T0 }, 2), "ok");
  assert.equal(early.n("getChatMember"), 0, "before the start time: nothing happens");
  const late = fakeTg({});
  assert.equal(await checkMember({ env: { ...ENV, GATE_START_AT: "2027-01-10T00:00:00+01:00" }, f: late.f, db: h.db, now: new Date("2027-01-10T00:00:01+01:00") }, 2), "no");
  assert.equal(late.n("getChatMember"), 1);
});

test("cache: a positive answer lives 10 minutes, a negative one is never cached", { skip }, async () => {
  const members: Record<number, Member> = { 1: { status: "member" }, 2: { status: "left" } };
  const t = fakeTg(members);
  const at = (ms: number) => ({ env: ENV, f: t.f, db: h.db, now: new Date(T0.getTime() + ms) });
  await checkMember(at(0), 1); await checkMember(at(CACHE_MS - 1000), 1);
  assert.equal(t.n("getChatMember"), 1, "second call is served from the cache");
  await checkMember(at(CACHE_MS + 1000), 1);
  assert.equal(t.n("getChatMember"), 2, "after 10 minutes Telegram is asked again");
  assert.equal(await checkMember(at(0), 2), "no");
  members[2] = { status: "member" }; // «Я подписался»
  assert.equal(await checkMember(at(1000), 2), "ok", "the negative answer was not cached");
});

test("fail open: any error except «user not found» lets the user in and tells the admin at most once an hour", { skip }, async () => {
  await h.db.query("DELETE FROM app_state");
  const t = fakeTg({ 9: { error: "Forbidden: bot is not a member of the channel chat", code: 403 } });
  const at = (ms: number) => ({ env: ENV, f: t.f, db: h.db, now: new Date(T0.getTime() + ms) });
  assert.equal(await checkMember(at(0), 9), "open");
  assert.equal(await checkMember(at(60_000), 9), "open");
  assert.equal(await checkMember(at(ADMIN_NOTICE_MS - 1000), 9), "open");
  const notes = () => t.sent().filter((c) => String(c.body.chat_id) === "777");
  assert.equal(notes().length, 1, "one notice within the hour");
  assert.match(notes()[0].body.text, /bot is not a member of the channel chat/);
  assert.equal(await checkMember(at(ADMIN_NOTICE_MS + 1000), 9), "open");
  assert.equal(notes().length, 2, "a new notice after the hour");
  const broken = (async () => { throw new Error("network down"); }) as unknown as typeof fetch;
  assert.equal(await checkMember({ env: ENV, f: broken, db: h.db, now: T0 }, 11), "open");
});

// ---------------------------------------------------------------- the bot
test("bot, private chat: a non-subscriber gets the gate message with [Подписаться] and [Я подписался] for /start, a command, text and a button", { skip }, async () => {
  const t = fakeTg({ 2: { status: "left" } });
  const c = { db: h.db, env: ENV, f: t.f, now: T0 };
  for (const text of ["/start", "/events", "привет"]) {
    t.calls.length = 0;
    await handleUpdate(dm(2, text) as any, c);
    assert.equal(t.sent().length, 1, text);
    const kb = t.sent()[0].body.reply_markup.inline_keyboard.flat();
    assert.deepEqual(kb.map((b: any) => b.url ?? b.callback_data), ["https://t.me/aicezhe", "gate:check"]);
    assert.match(t.sent()[0].body.text, /подпишитесь на наш канал/);
  }
  t.calls.length = 0;
  await handleUpdate(press(2, "f:c:parma") as any, c);
  assert.equal(t.n("answerCallbackQuery"), 1);
  assert.equal(t.calls.find((x) => x.method === "answerCallbackQuery")!.body.show_alert, true);
  assert.equal(t.sent().length, 1, "and the gate message");
});

test("bot: a subscriber, the admin and a gate that is off get the normal answers", { skip }, async () => {
  const t = fakeTg({ 1: { status: "member" }, 2: { status: "left" } });
  const c = { db: h.db, env: ENV, f: t.f, now: T0 };
  await handleUpdate(dm(1, "/help") as any, c);
  assert.ok(t.sent().length >= 1 && !t.sent().some((x) => /подпишитесь на наш канал/.test(x.body.text)), "member: the normal help");
  t.calls.length = 0;
  await handleUpdate(dm(777, "/help") as any, c);
  assert.equal(t.n("getChatMember"), 0, "the admin is not checked");
  assert.ok(t.sent().length >= 1 && !t.sent().some((x) => /подпишитесь на наш канал/.test(x.body.text)));
  t.calls.length = 0;
  await handleUpdate(dm(2, "/help") as any, { ...c, env: { ...ENV, GATE_CHANNEL: "" } });
  assert.equal(t.n("getChatMember"), 0, "gate off");
  assert.ok(!t.sent().some((x) => /подпишитесь на наш канал/.test(x.body.text)));
  t.calls.length = 0;
  await handleUpdate(dm(2, "/help") as any, { ...c, env: { ...ENV, GATE_START_AT: "2027-01-10T00:00:00+01:00" } });
  assert.equal(t.n("getChatMember"), 0, "before GATE_START_AT");
  assert.ok(!t.sent().some((x) => /подпишитесь на наш канал/.test(x.body.text)));
});

test("bot: «Я подписался» without a subscription edits the same message with a note; after subscribing it edits it and shows the start screen", { skip }, async () => {
  const members: Record<number, Member> = { 2: { status: "left" } };
  const t = fakeTg(members);
  const c = { db: h.db, env: ENV, f: t.f, now: T0 };
  await handleUpdate(dm(2, "/start") as any, c);
  t.calls.length = 0;
  await handleUpdate(press(2, "gate:check") as any, c);
  assert.equal(t.sent().length, 0, "no new message");
  const e1 = t.calls.find((x) => x.method === "editMessageText")!;
  assert.match(e1.body.text, /Подписка не найдена/);
  assert.equal(e1.body.message_id, 50);
  assert.equal(e1.body.reply_markup.inline_keyboard.flat().length, 2, "both buttons stay");
  members[2] = { status: "member" };
  t.calls.length = 0;
  await handleUpdate(press(2, "gate:check") as any, c);
  const e2 = t.calls.find((x) => x.method === "editMessageText")!;
  assert.match(e2.body.text, /Подписка найдена/);
  assert.ok(t.sent().length >= 1, "the normal start screen follows");
  assert.ok(!t.sent().some((x) => /подпишитесь на наш канал/.test(x.body.text)));
});

test("bot, groups: a non-subscriber's command gets one short line per hour, then silence; chatter and subscribers are untouched", { skip }, async () => {
  await h.db.query("DELETE FROM app_state");
  const t = fakeTg({ 1: { status: "member" }, 2: { status: "left" } });
  const c = { db: h.db, env: ENV, f: t.f, now: T0 };
  const grp = (id: number, text: string) => ({ message: { chat: { id: -100, type: "supergroup" }, from: { id }, text, message_id: 1 } });
  await handleUpdate(grp(2, "/events") as any, c);
  assert.equal(t.sent().length, 1);
  assert.equal(t.sent()[0].body.reply_markup.inline_keyboard.flat().length, 1, "only [Подписаться] in a group");
  await handleUpdate(grp(2, "/events") as any, c);
  await handleUpdate(grp(2, "/help") as any, c);
  assert.equal(t.sent().length, 1, "no spam");
  const checks = t.n("getChatMember");
  await handleUpdate(grp(2, "just talking") as any, c);
  assert.equal(t.n("getChatMember"), checks, "chatter is not gated and not checked");
  t.calls.length = 0;
  await handleUpdate(grp(1, "/help") as any, c);
  assert.ok(!t.sent().some((x) => /подпишитесь/i.test(x.body.text) && /канал/.test(x.body.text)), "a subscriber is not bothered");
  t.calls.length = 0;
  await handleUpdate({ ...press(2, "f:c:parma", -100) } as any, c);
  assert.equal(t.sent().length, 0, "a button in a group: only an alert, no message");
  assert.equal(t.n("answerCallbackQuery"), 1);
  await handleUpdate(grp(2, "/events") as any, { ...c, now: new Date(T0.getTime() + 61 * 60_000) });
  assert.equal(t.sent().length, 1, "after an hour the line may come again");
});

test("digests and invitations are not gated: runDigest sends without ever calling getChatMember", { skip }, async () => {
  const t = fakeTg({});
  await runDigest(h.db, "parma", { mode: "publish", now: T0, env: { ...ENV, TELEGRAM_CHANNEL_ID: "-1001" } as any, fetchImpl: t.f });
  assert.equal(t.n("getChatMember"), 0);
});

// ---------------------------------------------------------------- the Mini App contract
test("API: the 403 body carries the code and the link the UI maps to the gate screen", async () => {
  const route = handle(async () => { throw new HttpError(403, "Подпишитесь на канал", { code: "subscribe_required", url: "https://t.me/aicezhe" }); });
  const res = await route(new Request("http://x/api/me"), { params: Promise.resolve({}) });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { code: "subscribe_required", url: "https://t.me/aicezhe", error: "Подпишитесь на канал" });
});

const TOKEN = "123:abc";
function initData(user: object, authDate: number, token = TOKEN, tamper = false) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: "q", user: JSON.stringify(user) });
  const dcs = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", createHmac("sha256", secret).update(dcs).digest("hex"));
  if (tamper) p.set("user", JSON.stringify({ ...user, id: 1 }));
  return p.toString();
}
test("API: missing, forged, tampered or stale initData is a 403; a fresh signed one gives the user", () => {
  const now = Math.floor(Date.now() / 1000);
  const user = { id: 42, first_name: "A" };
  assert.equal(validateInitData(initData(user, now), TOKEN).id, 42);
  const status = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as HttpError).status; } return 0; };
  assert.equal(status(() => validateInitData("", TOKEN)), 403, "missing");
  assert.equal(status(() => validateInitData("auth_date=1&user=%7B%7D", TOKEN)), 403, "no hash");
  assert.equal(status(() => validateInitData(initData(user, now, "999:other"), TOKEN)), 403, "signed with another token");
  assert.equal(status(() => validateInitData(initData(user, now, TOKEN, true), TOKEN)), 403, "tampered");
  assert.equal(status(() => validateInitData(initData(user, now - 2 * 24 * 3600), TOKEN)), 403, "stale auth_date");
});
