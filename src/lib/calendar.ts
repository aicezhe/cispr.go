// Pure calendar helpers for the date picker. Dates are "YYYY-MM-DD" keys (a calendar day, no time zone);
// the only time-zone-aware step is turning a day + time into an instant, which goes through Rome time.
import { romeLocalToIso } from "./time.ts";

export const MAX_DAYS_AHEAD = 90;
export const MAX_PLACE_LENGTH = 80;

export const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]; // the week starts on Monday
const WEEKDAY_BY_JS_DAY = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

const z = (n: number) => String(n).padStart(2, "0");
export const keyOf = (y: number, m: number, d: number) => `${y}-${z(m)}-${z(d)}`;
export function parseKey(k: string): { y: number; m: number; d: number } {
  const [y, m, d] = k.split("-").map(Number);
  return { y, m, d };
}
const utc = (k: string) => {
  const { y, m, d } = parseKey(k);
  return Date.UTC(y, m - 1, d);
};

export function addDaysKey(k: string, n: number): string {
  const t = new Date(utc(k) + n * 86_400_000);
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Cells for one month, Monday first. null = empty cell before the 1st / after the last day.
export function monthGrid(y: number, m: number): (string | null)[] {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  const lead = (first + 6) % 7; // Monday = 0
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(keyOf(y, m, d));
  while (cells.length % 7) cells.push(null);
  return cells;
}

export type DayState = "past" | "ok" | "far";
export function dayState(k: string, todayKey: string, maxDays = MAX_DAYS_AHEAD): DayState {
  if (k < todayKey) return "past";
  if (k > addDaysKey(todayKey, maxDays)) return "far";
  return "ok";
}

export function shiftMonth(y: number, m: number, delta: number): { y: number; m: number } {
  const i = y * 12 + (m - 1) + delta;
  return { y: Math.floor(i / 12), m: (i % 12) + 1 };
}
// Arrows stop at the current month and at the month of the last allowed day.
export function canShift(y: number, m: number, delta: number, todayKey: string, maxDays = MAX_DAYS_AHEAD): boolean {
  const t = shiftMonth(y, m, delta);
  const a = parseKey(todayKey);
  const b = parseKey(addDaysKey(todayKey, maxDays));
  const idx = t.y * 12 + t.m;
  return idx >= a.y * 12 + a.m && idx <= b.y * 12 + b.m;
}

// "Вс, 21 декабря"
export function dateLabel(k: string): string {
  const { m, d } = parseKey(k);
  return `${WEEKDAY_BY_JS_DAY[new Date(utc(k)).getUTCDay()]}, ${d} ${MONTHS_GEN[m - 1]}`;
}

// A chosen day + "HH:MM" -> instant, reading the time as Rome time. Without a time the whole day is meant: start of that day.
export function dayToIso(k: string, time?: string): string | null {
  return romeLocalToIso(`${k}T${time || "00:00"}`);
}

// Place text from the form: spaces collapsed, trimmed, at most 80 characters. Empty string = nothing entered.
export function cleanPlace(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, MAX_PLACE_LENGTH).trim();
}

// For search: lower case and accents removed, so "Caffè" finds "caffe" and "Пилотта" is unaffected.
export const foldText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function placeMatches(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = foldText(cleanPlace(query));
  if (!q) return true; // empty = no filter
  return fields.some((f) => !!f && foldText(f).includes(q));
}
