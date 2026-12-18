// Time helpers. The city is Parma, so "today", "tomorrow" and "weekend" are computed in Europe/Rome,
// no matter where the server or the phone is.
export const TZ = "Europe/Rome";

type Slot = "any" | "today" | "tomorrow" | "weekend";

const dtf = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, year: "numeric", month: "numeric", day: "numeric",
  hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23", weekday: "short",
});

function romeParts(ms: number) {
  const p = Object.fromEntries(dtf.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second, wd: p.weekday };
}

// Offset of Rome from UTC at a given instant, in ms (e.g. +1h in winter).
function offsetMs(ms: number) {
  const p = romeParts(ms);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000;
}

// UTC instant of 00:00 in Rome on the given calendar day (day may overflow, Date.UTC normalises it).
function romeMidnight(y: number, m: number, d: number) {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - offsetMs(guess);
  t = guess - offsetMs(t); // re-check across a daylight-saving change
  return t;
}

export function slotRange(slot: Slot, now = Date.now()): [number, number] | null {
  if (slot === "any") return null;
  const { y, m, d, wd } = romeParts(now);
  const day = (n: number) => romeMidnight(y, m, d + n);
  if (slot === "today") return [now, day(1)];
  if (slot === "tomorrow") return [day(1), day(2)];
  // weekend: Saturday 00:00 to Monday 00:00 (if it is already the weekend, from now)
  if (wd === "Sat") return [now, day(2)];
  if (wd === "Sun") return [now, day(1)];
  const toSat = (6 - ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd) + 7) % 7;
  return [day(toSat), day(toSat + 2)];
}

export function matchesSlot(iso: string, slot: Slot, now = Date.now()) {
  const range = slotRange(slot, now);
  if (!range) return true;
  const t = new Date(iso).getTime();
  return t >= range[0] && t < range[1];
}

const dateFmt = new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Calendar day number in Rome, so "today" and "tomorrow" ignore the time of day.
const dayNo = (ms: number) => {
  const p = romeParts(ms);
  return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86_400_000);
};

// "Сегодня, 18:00" / "Завтра, 8:30" / "Сб, 19 дек, 11:00"
export function formatWhen(iso: string, now = Date.now()) {
  const t = new Date(iso).getTime();
  const diff = dayNo(t) - dayNo(now);
  const time = timeFmt.format(t);
  if (diff === 0) return `Сегодня, ${time}`;
  if (diff === 1) return `Завтра, ${time}`;
  return `${cap(dateFmt.format(t).replace(/\./g, ""))}, ${time}`;
}

// Value for <input type="datetime-local"> -> ISO string, interpreting the typed time as Rome time.
export function romeLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - offsetMs(guess);
  t = guess - offsetMs(t);
  return new Date(t).toISOString();
}

// Default value for the create form: tomorrow 19:00 Rome time.
export function defaultLocal(now = Date.now()) {
  const p = romeParts(now + 86_400_000);
  const z = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${z(p.m)}-${z(p.d)}T19:00`;
}
