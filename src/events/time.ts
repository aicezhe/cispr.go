// Time helpers. Everything the user sees is in Europe/Rome; the database stores UTC timestamps.
export const ROME = "Europe/Rome";

const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: ROME, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export type Parts = { y: number; m: number; d: number; hh: number; mm: number };
export function romeParts(date: Date): Parts {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour, mm: +p.minute };
}
export const pad = (n: number) => String(n).padStart(2, "0");
export const romeDate = (date: Date) => {
  const p = romeParts(date);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};
export const romeTime = (date: Date) => {
  const p = romeParts(date);
  return `${pad(p.hh)}:${pad(p.mm)}`;
};

// Rome wall-clock time -> real instant (handles summer/winter time by checking the offset twice).
export function romeLocal(y: number, m: number, d: number, hh = 0, mm = 0): Date {
  let t = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const p = romeParts(new Date(t));
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm);
    t += Date.UTC(y, m - 1, d, hh, mm) - shown;
  }
  return new Date(t);
}

// "2026-12-19T20:30+1:00" (seen in the wild), "2026-12-19T20:30:00+01:00", "2026-12-19T20:30" (Rome), "2026-12-19", "2026-12-19T19:30:00Z".
// Returns the instant and whether the string carried a time of day.
export function parseLooseIso(s: string): { date: Date; hasTime: boolean } | null {
  const m = s.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{1,2}(?::?\d{2})?)?)?$/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (m[4] === undefined) return { date: romeLocal(y, mo, d, 0, 0), hasTime: false };
  const hh = +m[4], mm = +m[5];
  if (hh > 23 || mm > 59) return null;
  const tz = m[7];
  if (!tz) return { date: romeLocal(y, mo, d, hh, mm), hasTime: true };
  let offMin = 0;
  if (tz !== "Z") {
    const t = tz.match(/^([+-])(\d{1,2}):?(\d{2})?$/)!;
    offMin = (t[1] === "-" ? -1 : 1) * (+t[2] * 60 + +(t[3] ?? 0));
  }
  return { date: new Date(Date.UTC(y, mo - 1, d, hh, mm) - offMin * 60_000), hasTime: true };
}

export const addDays = (date: Date, n: number) => new Date(date.getTime() + n * 86_400_000);
// Start of the Rome calendar day that contains `date`.
export const startOfRomeDay = (date: Date) => {
  const p = romeParts(date);
  return romeLocal(p.y, p.m, p.d, 0, 0);
};
export const endOfRomeDay = (date: Date) => {
  const p = romeParts(date);
  return new Date(romeLocal(p.y, p.m, p.d + 1, 0, 0).getTime() - 1);
};
// "2026-12-19" -> start of that Rome day
export const parseDay = (s: string): Date => {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Bad date "${s}", expected YYYY-MM-DD`);
  return romeLocal(+m[1], +m[2], +m[3], 0, 0);
};

export const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
export const MONTHS_GENITIVE = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
// Rome weekday number, 0 = Sunday
export const romeWeekday = (date: Date) => {
  const p = romeParts(date);
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
};
export const weekdayShort = (date: Date) => WEEKDAYS_SHORT[romeWeekday(date)];
export const dayMonth = (date: Date) => {
  const p = romeParts(date);
  return `${p.d} ${MONTHS_GENITIVE[p.m - 1]}`;
};
export const dayMonthYear = (date: Date) => `${dayMonth(date)} ${romeParts(date).y}`;
