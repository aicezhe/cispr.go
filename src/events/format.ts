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
  priceWeekend?: number | null;
  priceNote?: string | null;
  priceUnconfirmed?: boolean; // read by the model from an aggregator/press page only: shown with «(уточняется)»
  permanent?: boolean;
  venueId?: string | null;
  venueName?: string | null; // go.venues.name
  venueAddress?: string | null; // go.venues.address (or the hand-typed override)
  venueKind?: string | null; // go.venues.type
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

/** A club venue card (admin /venue and /venues clubs): 🪩, kind, address, site, and the two labels. Nothing else is claimed. */
export const MEMBERS_ONLY_LABEL = "только для членов AICS/Arci";
export const OUTSIDE_CITY_LABEL = "за городом";
export function clubCard(v: { name: string; address?: string | null; website?: string | null; kind_label?: string | null; members_only?: boolean; outside_city?: boolean; id?: string }): string {
  const tags = [v.kind_label, v.members_only ? MEMBERS_ONLY_LABEL : "", v.outside_city ? OUTSIDE_CITY_LABEL : ""].filter(Boolean).join(" · ");
  return [`${EMOJI.club} <b>${esc(v.name)}</b>${v.id ? ` <code>${String(v.id).slice(0, 8)}</code>` : ""}`, tags ? esc(tags) : "", v.address ? `📍 ${esc(v.address)}` : "", v.website ? esc(v.website) : ""].filter(Boolean).join("\n");
}

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

const money = (n: number) => "€" + (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ","));
export function priceLabel(e: Pick<DigestEvent, "priceType" | "priceFrom" | "priceTo"> & { priceReduced?: number | null; priceWeekend?: number | null }): string {
  if (e.priceType === "free") return "бесплатно";
  if (e.priceType === "paid") {
    // from = to: exact (weekday) price, plus the reduced and the weekend one if the source gave them. "от" only for an open end ("da 10 euro", to = null).
    // A plain range is shown as a range, never collapsed into its lower end.
    if (e.priceFrom !== null) {
      if (e.priceTo === null) return `от ${money(e.priceFrom)}`;
      if (e.priceTo !== e.priceFrom) return `${money(e.priceFrom)}–${money(e.priceTo).slice(1)}`;
      return [money(e.priceFrom), e.priceReduced != null ? `ред. ${money(e.priceReduced)}` : "", e.priceWeekend != null ? `в выходные ${money(e.priceWeekend)}` : ""].filter(Boolean).join(", ");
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
  return `${EMOJI[e.category]} ${romeTime(e.startAt)} · ${link(e)} — ${esc(e.placeName)} · ${priceLabel(e)}${unconfirmed(e)}${mark(e)}`;
}
const moreItem = (e: DigestEvent) => {
  const until = isMultiDay(e) && e.endAt ? ` (до ${dayMonth(e.endAt)})` : "";
  return `${link(e)}${until}${e.byUsers ? " 👥" : ""}`;
};

export function header(city: City, day: Date): string {
  return `🗓 <b>Сегодня в ${CITY_PREPOSITIONAL[city]} · ${dayMonthYear(day)}</b>`;
}

// Same-day = one occasion on one day. Multi-day events and exhibitions are "ongoing" and do not count towards the digest minimum.
export const isOngoing = (e: DigestEvent) => e.category === "exhibition" || isPermanent(e) || isMultiDay(e);
export const isSameDay = (e: DigestEvent) => !isOngoing(e);

const MAX_DESC = 200;
const cut = (t: string) => (t.length <= MAX_DESC ? t : t.slice(0, MAX_DESC - 1).trimEnd() + "…");

// ---- exhibition cards (shared by the digest, /events results and the weekend/week answers)
//   📍 venue · address            (once per venue; "📍 место уточняется" when the venue is unknown)
//   <b>title</b>
//   Временная выставка · до 31 января 2027 | Постоянная экспозиция | Выставка · дата окончания не указана
//   Цена: …                       (omitted when the price is unknown)
//   description                   (omitted when empty)
//   🔗 Подробнее                  (omitted without a url)
export const UNKNOWN_VENUE = "📍 место уточняется";
export const isPermanent = (e: DigestEvent) => e.permanent === true || e.venueKind === "permanent_place"; // never guessed: only the flag or the venue kind
const venueName = (e: DigestEvent) => e.venueName?.trim() || e.placeName.trim() || null;
const venueGroupKey = (e: DigestEvent) => (e.venueId ? `v:${e.venueId}` : venueName(e) ? `p:${venueName(e)!.toLowerCase()}` : "?");

export function venueHead(e: DigestEvent): string {
  const name = venueName(e);
  if (!name) return UNKNOWN_VENUE;
  const addr = e.venueAddress?.trim();
  return `📍 ${esc(name)}${addr ? ` · ${esc(addr)}` : ""}`;
}
export function exhibitionKind(e: DigestEvent): string {
  if (isPermanent(e)) return "Постоянная экспозиция";
  return e.endAt ? `Временная выставка · до ${dayMonthYear(e.endAt)}` : "Выставка · дата окончания не указана";
}
// a price only an aggregator or a newspaper gave is shown as unconfirmed
const unconfirmed = (e: DigestEvent) => (e.priceUnconfirmed && ((e.priceType === "paid" && (e.priceFrom !== null || e.priceTo !== null)) || e.priceType === "free") ? " (уточняется)" : "");
export function priceLine(e: DigestEvent): string | null {
  const note = e.priceNote?.trim() ? ` (${esc(e.priceNote.trim())})` : "";
  if (e.priceType === "free") return `Цена: бесплатно${unconfirmed(e)}${note}`;
  if (e.priceType === "paid" && (e.priceFrom !== null || e.priceTo !== null)) return `Цена: ${esc(priceLabel(e))}${unconfirmed(e)}${note}`;
  return note ? `Цена:${note}` : null;
}
/** One exhibition without the 📍 line. */
export function exhibitionBody(e: DigestEvent): string[] {
  const out = [`<b>${esc(e.title)}</b>`, exhibitionKind(e)];
  const price = priceLine(e);
  if (price) out.push(price);
  if (e.description?.trim()) out.push(esc(cut(e.description.trim())));
  if (e.url && /^https?:\/\//.test(e.url)) out.push(`🔗 <a href="${escAttr(e.url)}">Подробнее</a>`);
  if (e.byUsers) out.push(BY_USERS);
  return out;
}
/** A single card with its 📍 line. */
export const exhibitionBlock = (e: DigestEvent): string[] => [venueHead(e), ...exhibitionBody(e)];

/** Cards grouped by venue (sorted by venue name, unknown venues last): one unit per venue, a blank line between that venue's cards. */
export function exhibitionUnits(list: DigestEvent[]): string[] {
  const groups = new Map<string, DigestEvent[]>();
  for (const e of [...list].sort((a, b) => (venueName(a) ?? "\uffff").localeCompare(venueName(b) ?? "\uffff") || a.title.localeCompare(b.title))) {
    const k = venueGroupKey(e);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return [...groups.values()].map((g) => [venueHead({ ...g[0], venueAddress: g.find((x) => x.venueAddress?.trim())?.venueAddress ?? null }), ...g.map((e) => exhibitionBody(e).join("\n")).flatMap((c, i) => (i ? ["", c] : [c]))].join("\n"));
}

export type Digest = { messages: string[]; topEventId: string | null; lines: number; more: number };

// Events that belong to `day`: starting that day, or running through it (multi-day / exhibitions).
export function eventsForDay(all: DigestEvent[], day: Date): DigestEvent[] {
  const a = startOfRomeDay(day).getTime();
  const b = endOfRomeDay(day).getTime();
  return all.filter((e) => e.startAt.getTime() <= b && (isPermanent(e) || (e.endAt ?? e.startAt).getTime() >= a));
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
  return { lines, shown, rest: [...rest, ...exhibitions], exhibitions, count: list.length };
}

/** At most `max` exhibitions as cards (venue order), the others as «Ещё: names». */
export function exhibitionUnitsCapped(list: DigestEvent[], max: number): string[] {
  const ordered = [...list].sort((a, b) => (venueName(a) ?? "\uffff").localeCompare(venueName(b) ?? "\uffff") || a.title.localeCompare(b.title));
  const shown = ordered.slice(0, max);
  const units = exhibitionUnits(shown).flatMap((u, i, all) => (i < all.length - 1 ? [u, ""] : [u]));
  const rest = ordered.slice(max);
  return rest.length ? [...units, "", `Ещё: ${rest.map((e) => esc(e.title)).join(", ")}`] : units;
}

export function buildDigest(city: City, today: Date, events: DigestEvent[]): Digest {
  const block = dayBlock(events, today);
  const lines = [header(city, today), "", ...block.lines];
  if (block.exhibitions.length) {
    // the digest keeps 8 cards, the rest is named in one line
    const sorted = [...block.exhibitions];
    const cards = exhibitionUnitsCapped(sorted, MAX_LINES);
    lines.push(...(block.lines.length ? [""] : []), ...cards);
  }
  lines.push(...weekendBlock(events, today));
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
