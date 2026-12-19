// Digest text. Pure functions: events in, Telegram HTML out. Every piece of data is escaped.
import type { Env } from "./types.ts";
import { addDays, dayMonth, dayMonthYear, endOfRomeDay, romeDate, romeTime, romeWeekday, startOfRomeDay, weekdayShort } from "./time.ts";
import type { Category, City, PriceType } from "./types.ts";

export type DigestEvent = {
  id: string;
  title: string;
  startAt: Date;
  endAt: Date | null;
  allDay: boolean;
  placeName: string;
  category: Category;
  priceType: PriceType;
  priceFrom: number | null;
  priceTo: number | null;
  priceReduced?: number | null;
  url: string | null;
  byUsers?: boolean; // suggested by a user (shown with a mark)
  description?: string | null; // short summary (≤200 chars): shown in exhibition blocks
};

export const CITY_PREPOSITIONAL: Record<City, string> = { parma: "Парме", milano: "Милане", bologna: "Болонье" };
export const CITY_NOMINATIVE: Record<City, string> = { parma: "Парма", milano: "Милан", bologna: "Болонья" };
export const EMOJI: Record<Category, string> = { theater: "🎭", music: "🎶", cinema: "🎬", exhibition: "🎨", market: "🎄", sport: "⚽", club: "🪩", family: "👨‍👩‍👧", other: "📍" };
export const MAX_LINES = 8;
export const BY_USERS = "👥 от участников";
const mark = (e: DigestEvent) => (e.byUsers ? ` · ${BY_USERS}` : "");
export const TG_LIMIT = 4096;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

const money = (n: number) => "€" + (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ","));
export function priceLabel(e: Pick<DigestEvent, "priceType" | "priceFrom" | "priceTo"> & { priceReduced?: number | null }): string {
  if (e.priceType === "free") return "бесплатно";
  if (e.priceType === "paid") {
    // from = to: exact price (plus the reduced one if the source gave it). "от" only for an open end ("da 10 euro", to = null).
    // A plain range is shown as a range, never collapsed into its lower end.
    if (e.priceFrom !== null) {
      if (e.priceTo === null) return `от ${money(e.priceFrom)}`;
      if (e.priceTo !== e.priceFrom) return `${money(e.priceFrom)}–${money(e.priceTo).slice(1)}`;
      return e.priceReduced != null ? `${money(e.priceFrom)}, ред. ${money(e.priceReduced)}` : money(e.priceFrom);
    }
    if (e.priceTo !== null) return money(e.priceTo);
  }
  return "🎟 по ссылке";
}

// Multi-day = ends on a later Rome day than it starts.
export const isMultiDay = (e: DigestEvent) => !!e.endAt && romeDate(e.endAt) !== romeDate(e.startAt);
// A timed single-day event gets its own line; everything else goes to "Ещё".
export const isLineEvent = (e: DigestEvent) => !e.allDay && !isMultiDay(e);

const link = (e: DigestEvent) => (e.url && /^https?:\/\//.test(e.url) ? `<a href="${escAttr(e.url)}">${esc(e.title)}</a>` : esc(e.title));

export function eventLine(e: DigestEvent): string {
  return `${EMOJI[e.category]} ${romeTime(e.startAt)} · ${link(e)} — ${esc(e.placeName)} · ${priceLabel(e)}${mark(e)}`;
}
const moreItem = (e: DigestEvent) => {
  const until = isMultiDay(e) && e.endAt ? ` (до ${dayMonth(e.endAt)})` : "";
  return `${link(e)}${until}${e.byUsers ? " 👥" : ""}`;
};

export function header(city: City, day: Date): string {
  return `🗓 <b>Сегодня в ${CITY_PREPOSITIONAL[city]} · ${dayMonthYear(day)}</b>`;
}

// Same-day = one occasion on one day. Multi-day events and exhibitions are "ongoing" and do not count towards the digest minimum.
export const isOngoing = (e: DigestEvent) => e.category === "exhibition" || isMultiDay(e);
export const isSameDay = (e: DigestEvent) => !isOngoing(e);

const MAX_DESC = 200;
const cut = (t: string) => (t.length <= MAX_DESC ? t : t.slice(0, MAX_DESC - 1).trimEnd() + "…");

// One exhibition: place, "title · до {date year} · price", description, link. Unknown price or end date: that segment is left out.
export function exhibitionBlock(e: DigestEvent): string[] {
  const parts = [`<b>${esc(e.title)}</b>`];
  if (e.endAt) parts.push(`до ${dayMonthYear(e.endAt)}`);
  if (e.priceType === "free" || (e.priceType === "paid" && (e.priceFrom !== null || e.priceTo !== null))) parts.push(esc(priceLabel(e)));
  const out = [...(e.placeName.trim() ? [`📍 ${esc(e.placeName)}`] : []), parts.join(" · ")];
  if (e.description?.trim()) out.push(esc(cut(e.description.trim())));
  if (e.url && /^https?:\/\//.test(e.url)) out.push(`🔗 <a href="${escAttr(e.url)}">Подробнее</a>`);
  return out;
}

export type Digest = { messages: string[]; topEventId: string | null; lines: number; more: number };

// Events that belong to `day`: starting that day, or running through it (multi-day / exhibitions).
export function eventsForDay(all: DigestEvent[], day: Date): DigestEvent[] {
  const a = startOfRomeDay(day).getTime();
  const b = endOfRomeDay(day).getTime();
  return all.filter((e) => e.startAt.getTime() <= b && (e.endAt ?? e.startAt).getTime() >= a);
}

function weekendBlock(all: DigestEvent[], today: Date): string[] {
  if (romeWeekday(today) !== 5) return [];
  const sat = addDays(today, 1);
  const sun = addDays(today, 2);
  const picks = [...eventsForDay(all, sat), ...eventsForDay(all, sun)]
    .filter((e) => isLineEvent(e) || (e.allDay && !isMultiDay(e)))
    .sort((x, y) => x.startAt.getTime() - y.startAt.getTime())
    .slice(0, 5);
  if (!picks.length) return [];
  return [
    "",
    "<b>На выходных</b>",
    ...picks.map((e) => `${EMOJI[e.category]} ${weekdayShort(e.startAt)} ${e.allDay ? "" : romeTime(e.startAt) + " "}· ${link(e)} — ${esc(e.placeName)}${mark(e)}`),
  ];
}

// A single line longer than a message (a long «Ещё: …» list) is cut at ", " so Telegram never gets "message is too long".
function splitLong(line: string, limit: number): string[] {
  if (line.length <= limit) return [line];
  const out: string[] = [];
  let cur = "";
  for (const part of line.split(", ")) {
    const next = cur ? cur + ", " + part : part;
    if (next.length > limit - 1 && cur) { out.push(cur + ","); cur = part; } else cur = next;
  }
  if (cur) out.push(cur);
  return out.flatMap((s) => (s.length > limit ? s.match(new RegExp(`[\\s\\S]{1,${limit}}`, "g")) ?? [s] : [s]));
}

// Never splits an event: messages break between lines only.
export function splitLines(lines: string[], limit = TG_LIMIT): string[] {
  const out: string[] = [];
  let cur = "";
  for (const piece of lines) for (const l of splitLong(piece, limit)) {
    const next = cur ? cur + "\n" + l : l;
    if (next.length > limit && cur) {
      out.push(cur);
      cur = l;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

export type DayBlock = { lines: string[]; shown: DigestEvent[]; rest: DigestEvent[]; exhibitions: DigestEvent[]; count: number };

// The event lines for one day: up to MAX_LINES timed events sorted by time, everything else under «Ещё».
// `seen`: exhibition ids already printed in an earlier block of the same answer (weekend/week): they are shown once.
export function dayBlock(events: DigestEvent[], day: Date, seen?: Set<string>): DayBlock {
  const list = eventsForDay(events, day);
  const lined = list.filter(isLineEvent).sort((a, b) => a.startAt.getTime() - b.startAt.getTime() || a.title.localeCompare(b.title));
  const shown = lined.slice(0, MAX_LINES);
  const byTitle = (a: DigestEvent, b: DigestEvent) => a.title.localeCompare(b.title);
  const rest = [...lined.slice(MAX_LINES), ...list.filter((e) => !isLineEvent(e) && e.category !== "exhibition").sort(byTitle)];
  const exhibitions = list.filter((e) => !isLineEvent(e) && e.category === "exhibition" && !seen?.has(e.id)).sort(byTitle);
  for (const e of exhibitions) seen?.add(e.id);
  const lines = shown.map(eventLine);
  if (rest.length) lines.push(...(shown.length ? [""] : []), `Ещё: ${rest.map(moreItem).join(", ")}`);
  for (const e of exhibitions) lines.push(...(lines.length ? [""] : []), ...exhibitionBlock(e));
  return { lines, shown, rest: [...rest, ...exhibitions], exhibitions, count: list.length };
}

export function buildDigest(city: City, today: Date, events: DigestEvent[]): Digest {
  const block = dayBlock(events, today);
  const lines = [header(city, today), "", ...block.lines, ...weekendBlock(events, today)];
  const top = block.shown[0] ?? block.rest[0] ?? null;
  return { messages: splitLines(lines), topEventId: top?.id ?? null, lines: block.shown.length, more: block.rest.length };
}

export function deepLink(env: Env, param: string): string | null {
  const bot = env.BOT_USERNAME?.trim().replace(/^@/, "");
  const app = env.APP_SHORT_NAME?.trim();
  return bot && app ? `https://t.me/${bot}/${app}?startapp=${param}` : null;
}
export const digestButton = (env: Env, city: City, topEventId: string | null) => {
  const url = deepLink(env, topEventId ? `event_${topEventId}` : `city_${city}`);
  return url ? [[{ text: "Найти компанию", url }]] : undefined;
};
