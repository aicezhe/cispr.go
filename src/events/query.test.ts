import assert from "node:assert/strict";
import { test } from "node:test";
import { hasIntent, parseCity, parseDay, parseMessage, type ChatType } from "./query.ts";

const SAT = "2026-12-19"; // Saturday
const SUN = "2026-12-20";
const FRI = "2026-12-18";
const priv = (text: string, today = SAT) => parseMessage(text, { chatType: "private", botUsername: "cisprgobot", today });
const grp = (text: string, today = SAT, chatType: ChatType = "supergroup") => parseMessage(text, { chatType, botUsername: "cisprgobot", today });

test("city aliases and declensions, any case, Russian and Italian", () => {
  for (const w of ["Парма", "парме", "ПАРМУ", "Parma", "пармы"]) assert.equal(parseCity(`в ${w}`), "parma", w);
  for (const w of ["Милан", "Милане", "милана", "Milano", "Milan", "MILANO"]) assert.equal(parseCity(`в ${w}`), "milano", w);
  for (const w of ["Болонья", "Болонье", "болонью", "Bologna", "BOLOGNA"]) assert.equal(parseCity(`в ${w}`), "bologna", w);
  assert.equal(parseCity("пармезан"), null); // not a prefix match
  assert.equal(parseCity("куда пойти"), null);
});

test("day words: today, tomorrow, day after tomorrow, Italian", () => {
  assert.deepEqual(parseDay("сегодня", SAT), { kind: "day", date: SAT, label: "today" });
  assert.deepEqual(parseDay("oggi", SAT), { kind: "day", date: SAT, label: "today" });
  assert.deepEqual(parseDay("Завтра", SAT), { kind: "day", date: SUN, label: "tomorrow" });
  assert.deepEqual(parseDay("domani", SAT), { kind: "day", date: SUN, label: "tomorrow" });
  assert.deepEqual(parseDay("послезавтра", SAT), { kind: "day", date: "2026-12-21", label: "date" }); // not mistaken for "завтра"
  assert.equal(parseDay("ничего", SAT), null);
});
test("dates: DD.MM, DD.MM.YYYY, DD/MM, year roll-over, invalid", () => {
  assert.deepEqual(parseDay("25.12", SAT), { kind: "day", date: "2026-12-25", label: "date" });
  assert.deepEqual(parseDay("25.12.2026", SAT), { kind: "day", date: "2026-12-25", label: "date" });
  assert.deepEqual(parseDay("5/1", SAT), { kind: "day", date: "2027-01-05", label: "date" }); // already past this year -> next year
  assert.deepEqual(parseDay("01.01.27", SAT), { kind: "day", date: "2027-01-01", label: "date" });
  assert.deepEqual(parseDay("19.12", SAT), { kind: "day", date: SAT, label: "today" });
  assert.deepEqual(parseDay("20.12", SAT), { kind: "day", date: SUN, label: "tomorrow" });
  assert.equal(parseDay("31.02", SAT), null);
  assert.equal(parseDay("32.13.2026", SAT), null);
});
test("explicit past date is kept (the answer says it is over)", () => {
  assert.deepEqual(parseDay("01.12.2026", SAT), { kind: "day", date: "2026-12-01", label: "date" });
});
test("weekend: from a weekday, on Saturday, on Sunday", () => {
  assert.deepEqual(parseDay("на выходных", "2026-12-16"), { kind: "weekend", dates: ["2026-12-19", "2026-12-20"] });
  assert.deepEqual(parseDay("выходные", FRI), { kind: "weekend", dates: [SAT, SUN] });
  assert.deepEqual(parseDay("weekend", SAT), { kind: "weekend", dates: [SAT, SUN] });
  assert.deepEqual(parseDay("fine settimana", SUN), { kind: "weekend", dates: [SUN] }); // Sunday: only today is left
});
test("weekday names, next occurrence, today when it is that day", () => {
  assert.deepEqual(parseDay("в пятницу", SAT), { kind: "day", date: "2026-12-25", label: "date" });
  assert.deepEqual(parseDay("в субботу", SAT), { kind: "day", date: SAT, label: "today" });
  assert.deepEqual(parseDay("в воскресенье", SAT), { kind: "day", date: SUN, label: "tomorrow" });
  assert.equal(parseDay("venerdì", SAT)?.kind, "day");
  assert.deepEqual(parseDay("в понедельник", SAT), { kind: "day", date: "2026-12-21", label: "date" });
});

test("commands: /events, /tomorrow, /weekend with city and date", () => {
  assert.deepEqual(priv("/events"), { action: "answer", city: "parma", day: { kind: "day", date: SAT, label: "today" } });
  assert.deepEqual(priv("/events milano"), { action: "answer", city: "milano", day: { kind: "day", date: SAT, label: "today" } });
  assert.deepEqual(priv("/events 25.12 Болонья"), { action: "answer", city: "bologna", day: { kind: "day", date: "2026-12-25", label: "date" } });
  assert.deepEqual(priv("/events завтра"), { action: "answer", city: "parma", day: { kind: "day", date: SUN, label: "tomorrow" } });
  assert.deepEqual(priv("/tomorrow милане"), { action: "answer", city: "milano", day: { kind: "day", date: SUN, label: "tomorrow" } });
  assert.deepEqual(priv("/weekend", FRI), { action: "answer", city: "parma", day: { kind: "weekend", dates: [SAT, SUN] } });
  assert.deepEqual(priv("/events@cisprgobot"), priv("/events"));
  assert.equal(priv("/events blah blah").action, "help");
});
test("free text in a private chat: intent words, city, day", () => {
  assert.deepEqual(priv("Какие события завтра в Милане?"), { action: "answer", city: "milano", day: { kind: "day", date: SUN, label: "tomorrow" } });
  assert.deepEqual(priv("куда сходить на выходных"), { action: "answer", city: "parma", day: { kind: "weekend", dates: [SAT, SUN] } });
  assert.deepEqual(priv("афиша 25.12"), { action: "answer", city: "parma", day: { kind: "day", date: "2026-12-25", label: "date" } });
  assert.deepEqual(priv("cosa fare a Bologna domani"), { action: "answer", city: "bologna", day: { kind: "day", date: SUN, label: "tomorrow" } });
  assert.deepEqual(priv("eventi oggi"), { action: "answer", city: "parma", day: { kind: "day", date: SAT, label: "today" } });
  assert.deepEqual(priv("что делать?"), { action: "answer", city: "parma", day: { kind: "day", date: SAT, label: "today" } });
  for (const w of ["событие", "афиша", "куда сходить", "что делать", "eventi", "cosa fare"]) assert.ok(hasIntent(w), w);
});
test("unknown text in a private chat -> help; the weekend on a Sunday", () => {
  assert.equal(priv("привет").action, "help");
  assert.equal(priv("завтра в Милане").action, "help"); // no intent word
  assert.deepEqual(priv("что делать на выходных", SUN), { action: "answer", city: "parma", day: { kind: "weekend", dates: [SUN] } });
  assert.equal(priv("").action, "ignore");
});
test("groups: only commands and mentions, never general text", () => {
  assert.equal(grp("какие события завтра").action, "ignore");
  assert.equal(grp("привет всем").action, "ignore");
  assert.equal(grp("/start").action, "ignore");
  assert.equal(grp("/events").action, "answer");
  assert.equal(grp("/events@cisprgobot milano").action, "answer");
  assert.equal(grp("/events@otherbot").action, "ignore"); // addressed to another bot
  assert.equal(grp("/sources").action, "ignore");
  assert.deepEqual(grp("@CisprGoBot куда сходить завтра в Болонье"), { action: "answer", city: "bologna", day: { kind: "day", date: SUN, label: "tomorrow" } });
  assert.equal(grp("@cisprgobot привет").action, "help"); // mentioned, no intent
  assert.equal(grp("@someoneelse что делать").action, "ignore");
  assert.equal(grp("что делать", SAT, "group").action, "ignore");
});
test("channels are ignored", () => assert.equal(parseMessage("/events", { chatType: "channel", today: SAT }).action, "ignore"));
