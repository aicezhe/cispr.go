import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultTitle, displayPlace, invitationText, placeLine, titleOf } from "./meetupText.ts";

test("type = cafe, place = «парк»: «в кафе» and «Место встречи: парк», two independent lines", () => {
  assert.equal(defaultTitle("cafe"), "Идём в кафе");
  assert.equal(placeLine("парк", "Кафе"), "Место встречи: парк");
  const text = invitationText({ inviterName: "Аня", title: null, type: "cafe", typeLabel: "Кафе", place: "парк", when: "сб, 26 декабря, 18:00" });
  const lines = text.split("\n");
  assert.equal(lines[1], "«Идём в кафе»");
  assert.equal(lines[2], "Место встречи: парк");
  assert.match(lines[1], /в кафе/);
  assert.doesNotMatch(lines[1], /парк/); // the place never leaks into line 1
  assert.doesNotMatch(lines[2], /кафе/i);
});

test("the same word in type and place is shown twice, not collapsed", () => {
  const text = invitationText({ inviterName: "Аня", title: null, type: "cafe", typeLabel: "Кафе", place: "кафе Pascucci", when: "x" });
  assert.match(text, /«Идём в кафе»/);
  assert.match(text, /Место встречи: кафе Pascucci/);
  assert.equal(displayPlace("Кафе Рома", "Кафе"), "Кафе Рома"); // no colon: not the old format
  assert.equal(placeLine("парк", "Прогулка"), "Место встречи: парк");
});

test("old format «<Type>: place»: the prefix is stripped on display only", () => {
  assert.equal(displayPlace("Кафе: Pascucci", "Кафе"), "Pascucci");
  assert.equal(displayPlace("кафе:  Pascucci", "Кафе"), "Pascucci");
  assert.equal(displayPlace("Театр и музеи: Teatro Regio", "Театр и музеи"), "Teatro Regio");
  assert.equal(displayPlace("Кафе: Кафе Рома", "Кафе"), "Кафе Рома"); // only the leading prefix
  assert.equal(displayPlace("Прогулка: парк", "Кафе"), "Прогулка: парк"); // another type's label is not ours to strip
  assert.equal(displayPlace("Кафе:", "Кафе"), "Кафе:"); // nothing left: keep as typed
  assert.equal(placeLine("Кафе: Pascucci", "Кафе"), "Место встречи: Pascucci");
});

test("a title of its own wins; otherwise the type phrase only (never type + place)", () => {
  assert.equal(titleOf("Кофе и книги", "cafe"), "Кофе и книги");
  assert.equal(titleOf("  ", "walk"), "Идём на прогулку");
  assert.equal(titleOf(null, "club"), "Идём в клуб");
});
