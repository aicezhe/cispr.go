// Time helpers. The city is Parma, so "today", "tomorrow" and "weekend" are computed in Europe/Rome,
// no matter where the server or the phone is.
export const TZ = "Europe/Rome";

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

// Today's calendar date in Rome as "YYYY-MM-DD" (the city's "today", whatever the phone's time zone is).
export function romeTodayKey(now = Date.now()) {
  const p = romeParts(now);
  const z = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${z(p.m)}-${z(p.d)}`;
}
