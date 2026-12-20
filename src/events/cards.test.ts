/* eslint-disable @typescript-eslint/no-explicit-any */
// Exhibition cards: format, prices, grouping, pagination, digest, /missing, /setprice, /setvenue, the data file, descriptions of exhibitions.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { PAGE_BUDGET, answerDay, paginateCards } from "./answer.ts";
import { describePass } from "./describe.ts";
import { buildDigest, exhibitionBody, exhibitionKind, exhibitionUnits, exhibitionUnitsCapped, priceLabel, priceLine, venueHead, type DigestEvent } from "./format.ts";
import { parsePrice } from "./price.ts";
import { MANUAL_EXHIBITIONS } from "./sources.ts";
import { addSource, makeDb, TEST_URL } from "./testdb.ts";
import { romeLocal } from "./time.ts";
import { handPrice, seedVenues, validateSeedExhibitions } from "./venues.ts";

const NOW = romeLocal(2026, 12, 19, 10, 0);
let n = 0;
const ex = (o: Partial<DigestEvent> = {}): DigestEvent => ({
  id: `x${++n}`, title: "AMOR LOCI", startAt: romeLocal(2026, 10, 22, 0), endAt: romeLocal(2027, 1, 31, 23, 59), allDay: true, placeName: "APE Parma Museo", category: "exhibition",
  priceType: "unknown", priceFrom: null, priceTo: null, url: null, venueName: "APE Parma Museo", venueAddress: "Strada Garibaldi 5, Parma", ...o,
});

// ---- pure: the card ------------------------------------------------------------------------------------------------
test("card: temporary exhibition, every field present", () => {
  const e = ex({ priceType: "paid", priceFrom: 8, priceTo: 8, priceReduced: 5, description: "Выставка в музее APE Parma.", url: "https://example.org/amor?a=1&b=2" });
  assert.deepEqual([venueHead(e), ...exhibitionBody(e)], [
    "📍 APE Parma Museo · Strada Garibaldi 5, Parma",
    "<b>AMOR LOCI</b>",
    "Временная выставка · до 31 января 2027",
    "Цена: €8, ред. €5",
    "Выставка в музее APE Parma.",
    '🔗 <a href="https://example.org/amor?a=1&amp;b=2">Подробнее</a>',
  ]);
});
test("card: empty fields are omitted, never replaced by guesses", () => {
  const e = ex({ venueAddress: null });
  assert.deepEqual([venueHead(e), ...exhibitionBody(e)], ["📍 APE Parma Museo", "<b>AMOR LOCI</b>", "Временная выставка · до 31 января 2027"]); // no price, description, link, address
  assert.equal(priceLine(ex({ priceType: "paid" })), null); // "paid" without a number is unknown too
  assert.ok(!exhibitionBody(ex({ description: "  " })).some((l) => l.trim() === ""));
});
test("card: permanent = the flag or the venue kind permanent_place, nothing else; no end date = «дата окончания не указана»", () => {
  assert.equal(exhibitionKind(ex({ permanent: true, endAt: null })), "Постоянная экспозиция");
  assert.equal(exhibitionKind(ex({ venueKind: "permanent_place" })), "Постоянная экспозиция");
  assert.equal(exhibitionKind(ex({ venueKind: "museum", endAt: null })), "Выставка · дата окончания не указана");
  assert.equal(exhibitionKind(ex({ venueKind: "museum" })), "Временная выставка · до 31 января 2027");
  assert.doesNotMatch(exhibitionKind(ex({ permanent: true })), /до/);
});
test("card: unknown venue is «📍 место уточняется»; a place name without a venue row shows no address", () => {
  assert.equal(venueHead(ex({ venueName: null, placeName: "", venueAddress: null })), "📍 место уточняется");
  assert.equal(venueHead(ex({ venueName: null, placeName: "Palazzo del Governatore", venueAddress: null })), "📍 Palazzo del Governatore");
  assert.equal(venueHead(ex({ venueName: "A <b> & B", venueAddress: "Via <x>" })), "📍 A &lt;b&gt; &amp; B · Via &lt;x&gt;"); // escaped
});
test("price forms: free, full+reduced, weekday+weekend, range, «от» only when the source says «da»", () => {
  const f = (t: string) => { const p = parsePrice(t); return priceLabel({ priceType: p.type, priceFrom: p.from, priceTo: p.to, priceReduced: p.reduced, priceWeekend: p.weekend }); };
  assert.equal(f("ingresso libero"), "бесплатно");
  assert.equal(f("intero € 8; ridotto € 5"), "€8, ред. €5");
  assert.equal(f("feriale € 13; festivo € 15"), "€13, в выходные €15");
  assert.equal(f("€13, sabato e domenica €15"), "€13, в выходные €15");
  assert.equal(f("intero € 13; ridotto € 10; festivo € 15"), "€13, ред. €10, в выходные €15");
  assert.equal(f("€ 12"), "€12");
  assert.equal(f("da € 10"), "от €10");
  assert.equal(f("€5 - €8"), "€5–8");
  assert.equal(priceLine(ex({ priceType: "free" })), "Цена: бесплатно");
  assert.equal(priceLine(ex({ priceType: "paid", priceFrom: 13, priceTo: 13, priceWeekend: 15, priceNote: "до 18 лет <бесплатно>" })), "Цена: €13, в выходные €15 (до 18 лет &lt;бесплатно&gt;)");
});

// ---- pure: grouping, pagination, digest -----------------------------------------------------------------------------
test("grouping: sorted by venue name, one 📍 line per venue, unknown venue last", () => {
  const list = [
    ex({ title: "Zeta", venueName: "Palazzo Tarasconi", venueAddress: null }),
    ex({ title: "Beta", venueName: "APE Parma Museo" }),
    ex({ title: "Gaibazzi", venueName: null, placeName: "", venueAddress: null }),
    ex({ title: "Alfa", venueName: "APE Parma Museo" }),
  ];
  const units = exhibitionUnits(list);
  assert.equal(units.length, 3);
  assert.match(units[0], /^📍 APE Parma Museo · Strada Garibaldi 5, Parma\n<b>Alfa<\/b>[\s\S]*\n\n<b>Beta<\/b>/);
  assert.equal(units[0].match(/📍/g)!.length, 1); // two cards, one venue line
  assert.match(units[1], /^📍 Palazzo Tarasconi\n<b>Zeta<\/b>/);
  assert.match(units[2], /^📍 место уточняется\n<b>Gaibazzi<\/b>/);
});
test("pagination: cards are never split and every page fits the Telegram limit", () => {
  const units = Array.from({ length: 60 }, (_, i) => `📍 Venue ${i}\n<b>Title ${i}</b>\nВременная выставка · до 31 января 2027\n${"описание ".repeat(25)}`);
  const pages = paginateCards(units, 1200);
  assert.ok(pages.length > 3);
  assert.deepEqual(pages.flat(), units); // nothing lost, nothing duplicated, order kept
  assert.ok(pages[0].join("\n\n").length <= 1200);
  for (const p of pages) assert.ok(p.join("\n\n").length <= PAGE_BUDGET && p.join("\n\n").length < 4096);
  assert.equal(paginateCards([], 500).flat().length, 0);
});
test("digest: at most 8 exhibition cards, the rest in «Ещё: names»", () => {
  const list = Array.from({ length: 11 }, (_, i) => ex({ title: `Mostra ${String(i).padStart(2, "0")}`, venueName: `Venue ${String(i).padStart(2, "0")}`, venueAddress: null }));
  const flat = exhibitionUnitsCapped(list, 8).join("\n");
  assert.equal((flat.match(/<b>Mostra/g) ?? []).length, 8);
  assert.match(flat, /Ещё: Mostra 08, Mostra 09, Mostra 10$/);
  const today = romeLocal(2026, 12, 19, 8);
  const text = buildDigest("parma", today, [...list, ex({ id: "t1", title: "Concerto", category: "music", allDay: false, startAt: romeLocal(2026, 12, 19, 21), endAt: null, venueName: null, venueAddress: null })]).messages.join("\n");
  assert.match(text, /🎶 21:00 · Concerto/);
  assert.match(text, /Ещё: Mostra 08/);
  assert.ok(text.length < 4096);
});

// ---- database ------------------------------------------------------------------------------------------------------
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

async function reset() {
  await h.db.query("TRUNCATE event_sources, venues CASCADE; DELETE FROM app_state");
  src = await addSource(h.db, { name: "A", domain: "a.example" });
}
async function venue(name: string, o: { address?: string | null; type?: string; exhibitions_url?: string | null } = {}) {
  return (await h.db.query("INSERT INTO venues (city, name, type, address, exhibitions_url) VALUES ('parma',$1,$2,$3,$4) RETURNING id", [name, o.type ?? "museum", o.address ?? null, o.exhibitions_url ?? null])).rows[0].id as string;
}
async function exhibition(title: string, o: { venueId?: string | null; place?: string; end?: Date | null; url?: string | null; desc?: string | null; price?: string; permanent?: boolean; status?: string } = {}) {
  const p = o.price ? parsePrice(o.price) : null;
  return (await h.db.query(
    `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, category, fingerprint, primary_source_id, status, venue_id, url, description_short, permanent, price_type, price_from, price_to, price_reduced, price_weekend)
     VALUES ('parma',$1,$2,$3,true,$4,'exhibition',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [title, romeLocal(2026, 10, 1, 0), o.end === undefined ? romeLocal(2027, 3, 1, 23, 59) : o.end, o.place ?? "", `fp${++n}`, src.id, o.status ?? "ok", o.venueId ?? null, o.url ?? null, o.desc ?? null, o.permanent ?? false,
      p?.type ?? "unknown", p?.from ?? null, p?.to ?? null, p?.reduced ?? null, p?.weekend ?? null],
  )).rows[0].id as string;
}
const ENVB = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", BOT_USERNAME: "cisprgobot", APP_SHORT_NAME: "go", TELEGRAM_API_BASE: "http://tg.local" };
const DAY = { kind: "day", date: "2026-12-19", label: "today" } as const;

test("/events result: cards with the venue address from go.venues, grouped by venue, price and kind lines", { skip }, async () => {
  await reset();
  const ape = await venue("APE Parma Museo", { address: "Strada Garibaldi 5, Parma" });
  const perm = await venue("Museo Bodoniano", { address: null, type: "permanent_place" });
  await exhibition("AMOR LOCI", { venueId: ape, url: "https://example.org/amor", desc: "Выставка о городе.", price: "intero € 8; ridotto € 5" });
  await exhibition("Altra mostra", { venueId: ape, price: "ingresso libero" });
  await exhibition("Collezione Bodoni", { venueId: perm, end: null });
  await exhibition("Remo Gaibazzi", { venueId: null, place: "", end: romeLocal(2026, 12, 31, 23, 59) });
  const t = (await answerDay(h.db, "parma", DAY, ENVB, "2026-12-19")).messages.join("\n");
  assert.equal(t.match(/📍 APE Parma Museo · Strada Garibaldi 5, Parma/g)!.length, 1);
  assert.match(t, /<b>Altra mostra<\/b>\nВременная выставка · до 1 марта 2027\nЦена: бесплатно/);
  assert.match(t, /<b>AMOR LOCI<\/b>\nВременная выставка · до 1 марта 2027\nЦена: €8, ред\. €5\nВыставка о городе\.\n🔗 <a href="https:\/\/example\.org\/amor">Подробнее<\/a>/);
  assert.match(t, /📍 Museo Bodoniano\n<b>Collezione Bodoni<\/b>\nПостоянная экспозиция\n?(?!Цена)/); // no address, no price, no description, no link
  assert.match(t, /📍 место уточняется\n<b>Remo Gaibazzi<\/b>\nВременная выставка · до 31 декабря 2026/);
  assert.ok(t.indexOf("APE Parma Museo") < t.indexOf("Museo Bodoniano") && t.indexOf("Museo Bodoniano") < t.indexOf("место уточняется"));
  // the permanent one stays visible even though its start is long past and it has no end
  assert.match(t, /Collezione Bodoni/);
});

test("weekend answer: an exhibition is shown once, with the cards after the days", { skip }, async () => {
  await reset();
  const v = await venue("APE Parma Museo", { address: "Strada Garibaldi 5, Parma" });
  await exhibition("AMOR LOCI", { venueId: v });
  const t = (await answerDay(h.db, "parma", { kind: "weekend", dates: ["2026-12-19", "2026-12-20"] }, ENVB, "2026-12-19")).messages.join("\n");
  assert.equal((t.match(/AMOR LOCI/g) ?? []).length, 1);
});

test("pagination in the bot: first message ≤ 4096 with [Показать ещё]; the button sends the next cards; every card appears exactly once", { skip }, async () => {
  await reset();
  for (let i = 0; i < 45; i++) {
    const v = await venue(`Venue ${String(i).padStart(2, "0")}`, { address: `Via Roma ${i}, Parma` });
    await exhibition(`Mostra ${String(i).padStart(2, "0")}`, { venueId: v, url: `https://example.org/m${i}`, desc: "Очень подробное описание выставки. ".repeat(5).trim().slice(0, 190), price: "intero € 8; ridotto € 5" });
  }
  const a = await answerDay(h.db, "parma", DAY, ENVB, "2026-12-19");
  assert.equal(a.more, true);
  assert.ok(a.messages.every((m) => m.length <= 4096));
  assert.deepEqual(a.buttons[0], [{ text: "Показать ещё", callback_data: "f:p" }]);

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
  const ctx = () => ({ db: h.db, env: ENVB, f, now: new Date(NOW.getTime() + 20_000 * tick++) });
  const last = () => [...calls].reverse().find((x) => (x.method === "sendMessage" || x.method === "editMessageText") && x.body.reply_markup?.inline_keyboard?.length);
  await handleUpdate({ message: { chat: { id: 5, type: "private" }, from: { id: 5 }, text: "/events" } } as any, ctx());
  const press = (d: string) => { const l = last()!; return handleUpdate({ callback_query: { id: "c", from: { id: 5 }, data: d, message: { chat: { id: 5 }, message_id: l.method === "sendMessage" ? l.ret! : l.body.message_id } } } as any, ctx()); };
  await press("f:c:parma"); await press("f:d:today"); await press("f:t:all");
  let shown = calls.filter((c) => c.method === "sendMessage" || c.method === "editMessageText").at(-1)!;
  assert.ok(shown.body.text.length <= 4096);
  const texts = [shown.body.text as string];
  let guard = 0;
  while (shown.body.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === "f:p") && guard++ < 10) {
    const before = calls.length;
    await press("f:p");
    const out = calls.slice(before);
    assert.ok(out.some((c) => c.method === "editMessageReplyMarkup" && c.body.reply_markup.inline_keyboard.length === 0), "old button removed");
    shown = out.filter((c) => c.method === "sendMessage").at(-1)!;
    assert.ok(shown.body.text.length <= 4096);
    texts.push(shown.body.text);
  }
  const all = texts.join("\n");
  for (let i = 0; i < 45; i++) assert.equal((all.match(new RegExp(`<b>Mostra ${String(i).padStart(2, "0")}</b>`, "g")) ?? []).length, 1, `Mostra ${i}`);
  assert.ok(texts.length > 1);
  assert.ok(!shown.body.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === "f:p"), "the last page has no «Показать ещё»");
});

// ---- admin ---------------------------------------------------------------------------------------------------------
function fakeTg() {
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }));
  }) as unknown as typeof fetch;
  return { calls, f, text: () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text as string).join("\n") };
}
const msg = (text: string, id = 777, type: "private" | "group" = "private") => ({ message: { chat: { id, type }, from: { id }, text } });
const row = async (id: string) => (await h.db.query("SELECT * FROM events WHERE id = $1", [id])).rows[0];

test("/missing lists what is absent with the id and the fixing command; complete exhibitions are not listed", { skip }, async () => {
  await reset();
  const v = await venue("APE Parma Museo", { address: "Strada Garibaldi 5, Parma" });
  const bare = await venue("Palazzo Tarasconi", { address: null });
  const full = await exhibition("Completa", { venueId: v, url: "https://example.org/c", desc: "Описание.", price: "€ 8" });
  const a = await exhibition("Senza tutto <b>", { venueId: null, place: "" });
  const b = await exhibition("Senza indirizzo", { venueId: bare, url: "https://example.org/b", desc: "Описание.", price: "ingresso libero" });
  const tg = fakeTg();
  await handleUpdate(msg("/missing"), { db: h.db, env: ENVB, f: tg.f, now: NOW });
  const t = tg.text();
  assert.ok(!t.includes(full.slice(0, 8)) && !/Completa/.test(t));
  assert.match(t, new RegExp(`Senza tutto &lt;b&gt;</b> <code>${a.slice(0, 8)}</code>\\n   нет: цена, описание, площадка, ссылка`));
  assert.match(t, new RegExp(`/setprice ${a.slice(0, 8)} `));
  assert.match(t, new RegExp(`/describe ${a.slice(0, 8)} `));
  assert.match(t, new RegExp(`/setvenue ${a.slice(0, 8)} `));
  assert.match(t, new RegExp(`Senza indirizzo</b> <code>${b.slice(0, 8)}</code>\\n   нет: адрес`));
  assert.ok(tg.calls.every((c) => c.body.text.length <= 4096));
  // everything filled: a short "all good"
  await h.db.query("TRUNCATE events CASCADE");
  await exhibition("Completa", { venueId: v, url: "https://example.org/c", desc: "Описание.", price: "€ 8" });
  const tg2 = fakeTg();
  await handleUpdate(msg("/missing"), { db: h.db, env: ENVB, f: tg2.f, now: NOW });
  assert.match(tg2.text(), /Всё заполнено/);
});

test("/setprice: parsed, validated, escaped; /setvenue: exact or unique match; both admin + private chat only", { skip }, async () => {
  await reset();
  const v = await venue("APE Parma Museo", { address: "Strada Garibaldi 5" });
  await venue("Palazzo del Governatore");
  await venue("Palazzo Pigorini");
  const id = await exhibition("AMOR LOCI");
  const tg = fakeTg();
  const ctx = { db: h.db, env: ENVB, f: tg.f, now: NOW };
  const last = () => tg.calls.filter((c) => c.method === "sendMessage").at(-1)!.body.text as string;

  await handleUpdate(msg(`/setprice ${id.slice(0, 8)} feriale € 13; festivo € 15`), ctx);
  assert.match(last(), /Цена сохранена: €13, в выходные €15/);
  let e = await row(id);
  assert.deepEqual([e.price_type, Number(e.price_from), Number(e.price_to), Number(e.price_weekend)], ["paid", 13, 13, 15]);
  await handleUpdate(msg(`/setprice ${id} intero € 8; ridotto € 5`), ctx);
  e = await row(id);
  assert.deepEqual([Number(e.price_from), Number(e.price_reduced), e.price_weekend], [8, 5, null]);
  await handleUpdate(msg(`/setprice ${id} boh, vedremo`), ctx);
  assert.match(last(), /Не понял цену/);
  await handleUpdate(msg(`/setprice ${id} <b>€5</b>`), ctx);
  assert.match(last(), /без HTML/);
  await handleUpdate(msg(`/setprice ${id} ${"€5 ".repeat(60)}`), ctx);
  assert.match(last(), /до 120 символов/);
  await handleUpdate(msg(`/setprice zzzzzzzz €5`), ctx);
  assert.match(last(), /не найдено/);
  assert.equal(Number((await row(id)).price_from), 8, "invalid input changed nothing");
  await handleUpdate(msg(`/setprice ${id} -`), ctx);
  assert.equal((await row(id)).price_type, "unknown");

  await handleUpdate(msg(`/setvenue ${id} palazzo`), ctx);
  assert.match(last(), /несколько площадок[\s\S]*Palazzo del Governatore[\s\S]*Palazzo Pigorini/);
  assert.equal((await row(id)).venue_id, null);
  await handleUpdate(msg(`/setvenue ${id} Nonesiste`), ctx);
  assert.match(last(), /не найдена/);
  await handleUpdate(msg(`/setvenue ${id} <i>x</i>`), ctx);
  assert.match(last(), /без HTML/);
  await handleUpdate(msg(`/setvenue ${id} ape parma museo`), ctx);
  assert.match(last(), /Площадка сохранена: APE Parma Museo/);
  assert.equal((await row(id)).venue_id, v);

  // not the admin, or a group chat: nothing changes and the admin answers are not given
  const before = (await row(id)).price_type;
  for (const m of [msg(`/setprice ${id} € 99`, 5), msg(`/setprice ${id} € 99`, 777, "group"), msg(`/setvenue ${id} Palazzo Pigorini`, 5), msg(`/missing`, 5)]) {
    const t2 = fakeTg();
    await handleUpdate(m, { ...ctx, f: t2.f });
    assert.ok(!/Цена сохранена|Площадка сохранена|Чего не хватает/.test(t2.text()));
  }
  e = await row(id);
  assert.equal(e.price_type, before);
  assert.equal(e.venue_id, v);
});

// ---- the data file -------------------------------------------------------------------------------------------------
test("data/exhibitions.json: new fields validated; hand data (price forms, permanent, address, official_url, note) lands in the right columns", { skip }, async () => {
  assert.deepEqual(validateSeedExhibitions(), []);
  const base = { title: "T", place: "P", venue: null, start: "2026-01-01", end: "2026-12-31", verified: true, evidence: "x" };
  assert.equal(validateSeedExhibitions([{ ...base, price_full: -1 }, { ...base, price_reduced: 5 }, { ...base, official_url: "http://x" }, { ...base, address: "<b>" }, { ...base, end: null }, { ...base, price_note: "<i>" }]).length, 6);
  assert.deepEqual(validateSeedExhibitions([{ ...base, end: null, permanent: true }, { ...base, price_full: 13, price_weekend: 15, official_url: "https://x.example/p" }]), []);
  assert.deepEqual(handPrice({ ...base, price_full: 13, price_reduced: 10, price_weekend: 15 }), { type: "paid", from: 13, to: 13, reduced: 10, weekend: 15 });
  assert.deepEqual(handPrice({ ...base, price_text: "feriale € 13; festivo € 15" }), { type: "paid", from: 13, to: 13, weekend: 15 });
  assert.equal(handPrice(base), null);

  await reset();
  const extra = { ...base, title: "Hand data", venue: "APE Parma Museo", end: null, permanent: true, price_full: 13, price_weekend: 15, price_note: "до 18 лет бесплатно", address: "Strada della Pace 1", official_url: "https://pigorini.example/mostra" };
  MANUAL_EXHIBITIONS.push(extra);
  try {
    await seedVenues(h.db, JSON.parse(readFileSync(new URL("../../data/venues_parma.json", import.meta.url), "utf8")));
    const e = (await h.db.query("SELECT * FROM events WHERE title = 'Hand data'")).rows[0];
    assert.deepEqual([e.permanent, Number(e.price_from), Number(e.price_weekend), e.price_note, e.address_override, e.url, e.end_at], [true, 13, 15, "до 18 лет бесплатно", "Strada della Pace 1", "https://pigorini.example/mostra", null]);
    const card = (await answerDay(h.db, "parma", DAY, ENVB, "2026-12-19")).messages.join("\n");
    assert.match(card, /📍 APE Parma Museo · Strada della Pace 1\n<b>AMOR LOCI<\/b>[\s\S]*?\n\n<b>Hand data<\/b>\nПостоянная экспозиция\nЦена: €13, в выходные €15 \(до 18 лет бесплатно\)\n🔗/); // one venue line for both cards
    // the entries that existed before stay valid and untouched: no invented facts
    const aud = (await h.db.query("SELECT permanent, address_override, price_note, url FROM events WHERE title = 'LEI'")).rows[0];
    assert.deepEqual([aud.permanent, aud.address_override, aud.price_note, aud.url], [false, null, null, null]);
    const remo = (await h.db.query("SELECT venue_id, place_name FROM events WHERE title LIKE 'Remo Gaibazzi%'")).rows[0];
    assert.deepEqual([remo.venue_id, remo.place_name], [null, ""]); // kept, flagged by /missing
  } finally { MANUAL_EXHIBITIONS.pop(); }
});

// ---- descriptions of exhibitions -------------------------------------------------------------------------------------
test("descriptions: exhibitions are described from their own link or the venue's exhibitions page; without any link they stay empty", { skip }, async () => {
  await reset();
  const withPage = await venue("APE Parma Museo", { exhibitions_url: "https://ape.example/mostre" });
  const noPage = await venue("Palazzo del Governatore");
  const own = await exhibition("Mostra con link", { venueId: noPage, url: "https://own.example/mostra" });
  const viaVenue = await exhibition("AMOR LOCI", { venueId: withPage });
  const nowhere = await exhibition("Remo Gaibazzi", { venueId: null });
  const noUrlVenue = await exhibition("Senza pagina", { venueId: noPage });
  const manual = await exhibition("Gia descritta", { venueId: withPage, desc: "Текст админа." });
  await h.db.query("UPDATE events SET description_by = 'manual' WHERE id = $1", [manual]);
  const page = (t: string) => `<html><body><main><h1>${t}</h1><p>Mostra di opere esposte a Parma, aperta tutti i giorni dalle dieci alle diciotto. Ingresso da via Garibaldi.</p></main></body></html>`;
  const pages: Record<string, string> = { "https://own.example/mostra": page("Mostra con link"), "https://ape.example/mostre": page("AMOR LOCI") };
  const gets: string[] = [];
  const fetcher: any = { async allowed() { return true; }, async get(u: string) { gets.push(u); return pages[u] ? { url: u, status: 200, text: pages[u], hash: "h" } : { url: u, status: 404, text: "", hash: "h" }; }, stats: () => ({ requests: gets.length }) };
  const llmCalls: any[] = [];
  const f = (async (_u: string, init: any) => {
    llmCalls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ content: [{ type: "tool_use", input: { summary: "Выставка работ, представленных в Парме.", evidence: ["Mostra di opere esposte a Parma"] } }], usage: { input_tokens: 400, output_tokens: 40 } }));
  }) as unknown as typeof fetch;
  const rep = await describePass(h.db, { env: { ANTHROPIC_API_KEY: "k" }, fetcher, f, now: NOW });
  assert.ok(rep);
  assert.equal(rep.written, 2);
  assert.equal((await row(own)).description_by, "llm");
  assert.equal((await row(viaVenue)).description_source_url, "https://ape.example/mostre");
  assert.equal((await row(nowhere)).description_short, null);
  assert.equal((await row(noUrlVenue)).description_short, null);
  assert.equal((await row(manual)).description_short, "Текст админа.");
  assert.equal(llmCalls.length, 2);
  assert.ok(!gets.some((u) => u.includes("nowhere")) && gets.length === 2);
});

test("data/exhibitions.json: permanent collections have no end date, an existing venue, evidence, and no invented facts", { skip }, async () => {
  const venues = JSON.parse(readFileSync(new URL("../../data/venues_parma.json", import.meta.url), "utf8")).venues as { name: string; website: string | null }[];
  const perm = MANUAL_EXHIBITIONS.filter((x) => x.permanent);
  assert.ok(perm.length >= 7);
  for (const x of perm) {
    assert.equal(x.end ?? null, null, x.title);
    assert.ok(venues.some((v) => v.name === x.venue), `${x.title}: venue ${x.venue} is in venues_parma.json`);
    assert.match(x.evidence, /official|\.it|\.org|complessopilotta|unipr/i);
    assert.equal(x.description, undefined, `${x.title}: no description without a source`);
    if (x.official_url) { // the link is on the venue's own site
      const site = venues.find((v) => v.name === x.venue)!.website;
      const parent = site ?? "https://complessopilotta.it/";
      assert.equal(new URL(x.official_url).hostname.replace(/^www\./, ""), new URL(parent).hostname.replace(/^www\./, ""), x.title);
    }
  }
  // prices only where the official page was read: exactly these three
  assert.deepEqual(perm.filter((x) => x.price_full !== undefined).map((x) => [x.venue, x.price_full, x.price_reduced ?? null]).sort(), [["Fondazione Magnani-Rocca", 15, null], ["Museo Glauco Lombardi", 7, 5], ["Museo d'Arte Cinese ed Etnografico", 5, 2]].sort());
  assert.deepEqual(validateSeedExhibitions(), []);
  // they render as "Постоянная экспозиция" cards without «до …»
  await reset();
  await seedVenues(h.db, JSON.parse(readFileSync(new URL("../../data/venues_parma.json", import.meta.url), "utf8")));
  await h.db.query("UPDATE events SET status = 'ok'; UPDATE event_sources SET status = 'active'");
  const t = (await answerDay(h.db, "parma", DAY, ENVB, "2026-12-19")).messages.join("\n");
  assert.match(t, /<b>Collezione del Museo Glauco Lombardi<\/b>\nПостоянная экспозиция\nЦена: €7, ред\. €5 \(бесплатно до 14 лет\)\n🔗/);
  assert.match(t, /📍 Museo Glauco Lombardi · Strada G\. Garibaldi 15, Parma/);
  assert.match(t, /<b>Collezioni della Galleria Nazionale<\/b>\nПостоянная экспозиция\n🔗/); // no price: not confirmed
});
