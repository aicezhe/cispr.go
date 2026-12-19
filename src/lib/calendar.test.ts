import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_DAYS_AHEAD, addDaysKey, canShift, cleanPlace, dateLabel, dayState, dayToIso, monthGrid, placeMatches, shiftMonth } from "./calendar.ts";
import { romeTodayKey } from "./time.ts";

const TODAY = "2026-12-19"; // a Saturday

test("month grid starts on Monday and is padded to whole weeks", () => {
  const g = monthGrid(2026, 12); // 1 Dec 2026 is a Tuesday
  assert.equal(g[0], null);
  assert.equal(g[1], "2026-12-01");
  assert.equal(g.length % 7, 0);
  assert.equal(g.filter(Boolean).length, 31);
  assert.equal(monthGrid(2026, 6)[0], "2026-06-01"); // 1 June 2026 is a Monday: no leading blanks
  assert.equal(monthGrid(2028, 2).filter(Boolean).length, 29); // leap year
});
test("past dates are disabled, today is allowed", () => {
  assert.equal(dayState("2026-12-18", TODAY), "past");
  assert.equal(dayState(TODAY, TODAY), "ok");
  assert.equal(dayState("2026-12-20", TODAY), "ok");
});
test("90-day limit: day 90 is allowed, day 91 is not", () => {
  const last = addDaysKey(TODAY, MAX_DAYS_AHEAD);
  assert.equal(last, "2027-03-19");
  assert.equal(dayState(last, TODAY), "ok");
  assert.equal(dayState(addDaysKey(last, 1), TODAY), "far");
});
test("month and year boundaries", () => {
  assert.equal(addDaysKey("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysKey("2027-01-31", 1), "2027-02-01");
  assert.deepEqual(shiftMonth(2026, 12, 1), { y: 2027, m: 1 }); // Dec -> Jan 2027
  assert.deepEqual(shiftMonth(2027, 1, -1), { y: 2026, m: 12 });
  assert.deepEqual(shiftMonth(2026, 12, 13), { y: 2028, m: 1 });
});
test("month arrows stop at the current month and at the 90-day horizon", () => {
  assert.equal(canShift(2026, 12, -1, TODAY), false);
  assert.equal(canShift(2026, 12, 1, TODAY), true);
  assert.equal(canShift(2027, 2, 1, TODAY), true); // March 2027 holds day 90
  assert.equal(canShift(2027, 3, 1, TODAY), false);
  assert.equal(canShift(2027, 3, -1, TODAY), true);
});
test("Russian labels", () => {
  assert.equal(dateLabel("2026-12-20"), "Вс, 20 декабря");
  assert.equal(dateLabel("2027-01-01"), "Пт, 1 января");
  assert.equal(dateLabel("2027-03-08"), "Пн, 8 марта");
});
test("day + time -> instant in Europe/Rome (winter, summer, DST change); no time = start of the day", () => {
  assert.equal(dayToIso("2026-12-20", "19:00"), "2026-12-20T18:00:00.000Z");
  assert.equal(dayToIso("2027-07-01", "19:00"), "2027-07-01T17:00:00.000Z");
  assert.equal(dayToIso("2027-03-28", "10:00"), "2027-03-28T08:00:00.000Z"); // DST starts 28 Mar 2027 at 02:00
  assert.equal(dayToIso("2026-12-20"), "2026-12-19T23:00:00.000Z"); // 00:00 Rome
});
test("Rome 'today' near midnight does not follow the phone's zone", () => {
  assert.equal(romeTodayKey(Date.parse("2026-12-19T23:30:00Z")), "2026-12-20");
  assert.equal(romeTodayKey(Date.parse("2026-12-19T22:30:00Z")), "2026-12-19");
});

test("place text: empty, spaces, length, accents, HTML", () => {
  assert.equal(cleanPlace(""), "");
  assert.equal(cleanPlace("   \n\t "), "");
  assert.equal(cleanPlace("  Parco   Ducale  "), "Parco Ducale");
  assert.equal(cleanPlace("x".repeat(200)).length, 80);
  assert.equal(cleanPlace("a".repeat(79) + " b").length, 79); // cut at 80, trailing space trimmed
  assert.equal(cleanPlace("<b>Caffè</b> & Co"), "<b>Caffè</b> & Co"); // kept verbatim: React renders it as text, never as markup
});
test("place search: case-insensitive, accents ignored, empty = no filter", () => {
  assert.ok(placeMatches("", "anything"));
  assert.ok(placeMatches("   ", null));
  assert.ok(placeMatches("caffe", "Caffè Orientale", null));
  assert.ok(placeMatches("CAFFÈ", "caffe centrale"));
  assert.ok(placeMatches("ducale", "Parco", "Viale Piacenza, Parco Ducale"));
  assert.ok(placeMatches("пилотт", "Кафе у Пилотты"));
  assert.ok(!placeMatches("regio", "Teatro Due", "Viale Basetti"));
});
