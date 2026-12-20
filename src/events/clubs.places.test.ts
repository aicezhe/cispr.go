/* eslint-disable @typescript-eslint/no-explicit-any */
// Clubs as a places list in the bot (🪩 Клубы): groups right under the answer, cards, Bologna.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { seedClubs, type ClubFile } from "./clubs.ts";
import { makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => {
  if (skip) return;
  h = await makeDb();
  await h.db.query("CREATE TABLE meetups (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text, activity_id uuid, title text, scheduled_at timestamptz, max_people int, status text DEFAULT 'open', is_private boolean NOT NULL DEFAULT false)");
  await h.db.query("CREATE TABLE meetup_participants (meetup_id uuid, status text)");
});
after(async () => { if (h) await h.drop(); });

const DATA = new URL("../../data/", import.meta.url).pathname;
const NOW = romeLocal(2026, 12, 19, 10, 0);
const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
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

test("Клубы Болоньи: groups under the answer («событий нет, но есть постоянные данные»), cards with kind, address and map link, 5 per page", { skip }, async () => {
  for (const c of ["parma", "milano", "bologna"]) await seedClubs(h.db, JSON.parse(readFileSync(`${DATA}clubs_${c}.json`, "utf8")) as ClubFile);
  const b = bot();
  await b.say("/events"); await b.press("f:c:bologna"); await b.press("f:d:today"); await b.press("f:t:club");
  assert.match(b.text(), /Болонье \(клуб\) событий нет, но есть постоянные данные:/);
  assert.deepEqual(b.labels().slice(0, 5), ["🪩 Дискотеки · 8", "🎸 Живая музыка · 6", "🎟 Клубы Arci · 3", "🔊 Техно · 2", "Все · 19"]);
  await b.press("f:g:disco");
  assert.match(b.text(), /Клубы · Болонья<\/b> · 🪩 Дискотеки \(1\/2\)/);
  assert.equal((b.text().match(/\n\n<b>/g) ?? []).length, 5);
  assert.match(b.text(), /<a href="https:\/\/www\.google\.com\/maps\/search[^"]*">Карта<\/a>/);
  assert.doesNotMatch(b.text(), /<code>|[0-9a-f]{8}\n/, "no ids in the list");
  assert.ok(!b.text().split("\n").slice(1).join("\n").includes("🪩"), "the emoji is only in the heading line, not on every card");
  assert.doesNotMatch(b.text(), /📍|🗺|👥/);
  await b.press("f:g:gb");
  assert.match(b.text(), /Мест: 19/);
});
