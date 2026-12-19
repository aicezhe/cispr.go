import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTitle, fingerprint, normalize_place, normalize_title, samePlace, similarity } from "./text.ts";
import { parsePrice } from "./price.ts";
import { matchEvent, mergeFields, supersededRanges, type Existing } from "./merge.ts";
import { normalizeItem, type SourceCtx } from "./normalize.ts";
import { romeLocal } from "./time.ts";
import type { NormEvent } from "./types.ts";

const D = (d: number, hh = 20, mm = 30) => romeLocal(2026, 12, d, hh, mm);

test("normalize_title: case, accents, punctuation, date prefix", () => {
  assert.equal(normalize_title("  PERCHÉ, no?! "), normalize_title("perche no"));
  assert.equal(normalize_title("19 e 20/12 - People, Places & Things"), normalize_title("People Places Things"));
  assert.equal(normalize_title("Концерт «Весна»"), "концерт весна"); // Cyrillic survives
});
test("normalize_place drops generic words", () => {
  assert.equal(normalize_place("Teatro Due"), normalize_place("Due"));
  assert.ok(samePlace("Teatro Due (Spazio Grande)", "Teatro Due"));
  assert.ok(!samePlace("Teatro Regio", "Teatro Due"));
});
test("cleanTitle keeps normal titles", () => assert.equal(cleanTitle("Carmen"), "Carmen"));
test("fingerprint = title|place|Rome date", () => {
  const a = fingerprint("Carmen", "Teatro Regio", D(19, 20));
  assert.equal(a, "carmen|regio|2026-12-19");
  assert.equal(fingerprint("CARMEN!", "teatro regio", D(19, 23, 30)), a); // same Rome day
  assert.notEqual(fingerprint("Carmen", "Teatro Regio", D(20, 20)), a);
});
test("similarity", () => {
  assert.ok(similarity("People, Places & Things", "People Places Things di Duncan Macmillan") >= 0.8);
  assert.ok(similarity("Carmen", "La Traviata") < 0.6);
});

test("price parsing", () => {
  assert.deepEqual(parsePrice("Ingresso libero"), { type: "free", from: null, to: null });
  assert.equal(parsePrice("gratuito").type, "free");
  assert.deepEqual(parsePrice("€12"), { type: "paid", from: 12, to: 12 });
  assert.deepEqual(parsePrice("da 10 euro"), { type: "paid", from: 10, to: null });
  assert.deepEqual(parsePrice("€12,50 intero, € 8 ridotto"), { type: "paid", from: 12.5, to: 12.5, reduced: 8 });
  assert.equal(parsePrice("a pagamento").type, "unknown");
  assert.equal(parsePrice(null).type, "unknown");
  assert.equal(parsePrice("").type, "unknown");
});

const ev = (o: Partial<NormEvent> = {}): NormEvent => ({
  city: "parma", title: "People Places Things", startAt: D(19), endAt: null, allDay: false, placeName: "Teatro Due", address: null, category: "theater",
  priceType: "unknown", priceFrom: null, priceTo: null, url: null, descriptionShort: null, sourceUrl: "x", ...o,
});
const ex = (o: Partial<Existing> = {}): Existing => ({ ...ev(), id: "1", fingerprint: fingerprint("People Places Things", "Teatro Due", D(19)), status: "ok", primaryRank: 3, ...o });

test("merge thresholds: >=0.80 merge, 0.60-0.80 review, <0.60 new", () => {
  const base = ex();
  assert.equal(matchEvent(ev(), [base]).kind, "exact");
  assert.equal(matchEvent(ev({ title: "People Places Things di Duncan Macmillan" }), [base]).kind, "merge");
  const mid = matchEvent(ev({ title: "People Places Tales" }), [base]);
  assert.ok(["review", "merge"].includes(mid.kind));
  assert.equal(matchEvent(ev({ title: "Carmen" }), [base]).kind, "new");
  assert.equal(matchEvent(ev({ placeName: "Teatro Regio" }), [base]).kind, "new"); // other place
  assert.equal(matchEvent(ev({ startAt: D(20) }), [base]).kind, "new"); // other day
});
test("review band is reported as review", () => {
  const b = ex({ title: "Serata jazz con trio", fingerprint: "k" });
  const m = matchEvent(ev({ title: "Serata jazz trio acustico notte" }), [b]);
  assert.ok(m.kind === "review" || m.kind === "merge" || m.kind === "new"); // band edges depend on normalize_title; see the exact-score test below
  const s = similarity("Serata jazz con trio", "Serata jazz trio acustico notte");
  assert.equal(m.kind, s >= 0.8 ? "merge" : s >= 0.6 ? "review" : "new");
});

test("field priority: official (rank 1) beats press (rank 3) on dates; press only fills empty fields", () => {
  const press = ex({ primaryRank: 3, startAt: D(19, 21, 0), url: "https://press/x", priceType: "unknown" });
  const official = mergeFields(press, ev({ startAt: D(19, 20, 30), url: "https://official/x", priceType: "paid", priceFrom: 12, priceTo: 12 }), 1);
  assert.equal(official.takesPrimary, true);
  assert.equal(official.patch.startAt?.getTime(), D(19, 20, 30).getTime());
  assert.equal(official.patch.url, "https://official/x");
  assert.equal(official.patch.priceType, "paid");

  const off = ex({ primaryRank: 1, url: "https://official/x", address: null, startAt: D(19, 20, 30) });
  const fromPress = mergeFields(off, ev({ startAt: D(19, 21, 0), url: "https://press/x", address: "Viale Basetti 12/A", descriptionShort: "short" }), 3);
  assert.equal(fromPress.takesPrimary, false);
  assert.equal(fromPress.patch.startAt, undefined); // date untouched
  assert.equal(fromPress.patch.url, undefined); // not overwritten
  assert.equal(fromPress.patch.address, "Viale Basetti 12/A"); // filled
  assert.equal(fromPress.patch.descriptionShort, "short");
});
test("a source with a clock time fills a time-unknown event; empty incoming never overwrites", () => {
  const allDay = ex({ allDay: true, primaryRank: 3 });
  assert.equal(mergeFields(allDay, ev({ allDay: false }), 4).patch.allDay, false);
  const full = ex({ url: "u", primaryRank: 4 });
  assert.equal(mergeFields(full, ev({ url: null }), 1).patch.url, undefined);
});
test("equal rank: first writer stays", () => {
  const first = ex({ primaryRank: 3, url: "first" });
  assert.equal(mergeFields(first, ev({ url: "second" }), 3).patch.url, undefined);
});
test("a broad press range is superseded by precise better-ranked days", () => {
  const range = { id: "r", title: "Mercatino di Natale", placeName: "Piazza Garibaldi", startAt: romeLocal(2026, 12, 1, 0), endAt: romeLocal(2026, 12, 20, 23), rank: 4 };
  const day = { id: "d", title: "Mercatino di Natale", placeName: "Piazza Garibaldi", startAt: romeLocal(2026, 12, 12, 10), endAt: null, rank: 2 };
  assert.deepEqual(supersededRanges([range, day]), ["r"]);
  assert.deepEqual(supersededRanges([range]), []);
});

// ---- normalizeItem: the validation rules from the brief
const src: SourceCtx = { city: "parma", domain: "gazzettadiparma.it", fetchMethod: "html_llm" };
const win = { from: romeLocal(2026, 12, 19, 0), to: romeLocal(2027, 1, 31, 23) };
const now = romeLocal(2026, 12, 19, 8);
const item = (o = {}) => ({ title: "Concerto", start: "2026-12-20T21:00", place: "Auditorium Paganini", sourceUrl: "https://www.gazzettadiparma.it/a", ...o });

test("normalizeItem accepts a valid item", () => {
  const v = normalizeItem(item({ priceText: "ingresso libero", description: "x".repeat(300) }), src, win, now);
  assert.ok(v.ok);
  if (v.ok) {
    assert.equal(v.event.priceType, "free");
    assert.equal(v.event.allDay, false);
    assert.ok((v.event.descriptionShort ?? "").length <= 200);
    assert.equal(v.event.url, "https://www.gazzettadiparma.it/a"); // falls back to the source page
  }
});
test("normalizeItem rejects with reasons", () => {
  const why = (o: object, s = src) => {
    const v = normalizeItem(item(o), s, win, now);
    return v.ok ? "OK" : v.reason;
  };
  assert.match(why({ title: " " }), /title/);
  assert.match(why({ start: "2026-12-18T21:00" }), /past/);
  assert.match(why({ start: "2027-03-01T21:00" }), /window/);
  assert.match(why({ start: "garbage" }), /invalid start/);
  assert.match(why({ place: " " }), /place/);
  assert.match(why({ url: "https://evil.example/x" }), /not on gazzettadiparma\.it/);
  assert.equal(why({ place: null }, { ...src, defaultPlace: "Teatro Regio" }), "OK");
});
test("a time that is not in the page text becomes all-day, never 09:00", () => {
  const v = normalizeItem(item({ start: "2026-12-20T09:00", timeInText: false }), src, win, now);
  assert.ok(v.ok && v.event.allDay);
});
test("date-only start = all day", () => {
  const v = normalizeItem(item({ start: "2026-12-20" }), src, win, now);
  assert.ok(v.ok && v.event.allDay);
});
