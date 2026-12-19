// Public event queries: turns a chat message into "which city, which day". Rule-based, pure, no LLM, no I/O.
// Everything a person might type is matched here, so the rules are easy to read and to extend (see the lists below).
import type { ActivityId } from "./typeMap.ts";
import type { City } from "./types.ts";

export type Day = { kind: "day"; date: string; label: "today" | "tomorrow" | "date" } | { kind: "weekend"; dates: string[] } | { kind: "week"; dates: string[] };
export type Parsed = { action: "answer"; city: City; day: Day } | { action: "help"; unknown?: true } | { action: "flow"; name: "suggest" | "myevents" } | { action: "forget" } | { action: "ignore" };
export type ChatType = "private" | "group" | "supergroup" | "channel";
export type ParseCtx = { chatType: ChatType; botUsername?: string; today: string }; // today = "YYYY-MM-DD" in Rome

// ---- date keys ("YYYY-MM-DD"), no time zone involved
const z = (n: number) => String(n).padStart(2, "0");
const keyOf = (y: number, m: number, d: number) => `${y}-${z(m)}-${z(d)}`;
const utc = (k: string) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
export function addDays(k: string, n: number): string {
  const t = new Date(utc(k) + n * 86_400_000);
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
const dow = (k: string) => new Date(utc(k)).getUTCDay(); // 0 = Sunday
const validDate = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

// ---- cities. TODO (edit me): add aliases here. Case is ignored; the lists cover declensions.
const L = "(?<![\\p{L}\\p{N}])"; // "not preceded by a letter": JS \b does not work for Cyrillic
const R = "(?![\\p{L}\\p{N}])";
const CITY_WORDS: [City, string[]][] = [
  ["parma", ["парма", "парме", "парму", "пармы", "пармой", "пармою", "parma"]],
  ["milano", ["милан", "милана", "милану", "милане", "миланом", "milano", "milan"]],
  ["bologna", ["болонья", "болонье", "болонью", "болоньи", "болоньей", "болоньею", "bologna"]],
];
const CITY_RE = CITY_WORDS.map(([c, ws]) => [c, new RegExp(`${L}(?:${ws.join("|")})${R}`, "u")] as const);

export function parseCity(text: string): City | null {
  const t = norm(text);
  for (const [c, re] of CITY_RE) if (re.test(t)) return c;
  return null;
}

export const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();

// ---- days
const WEEKDAYS: [number, string][] = [
  [1, "понедельн\\p{L}*|пн|lunedi|lunedì"],
  [2, "вторник\\p{L}*|вт|martedi|martedì"],
  [3, "сред[ауы]|ср|mercoledi|mercoledì"],
  [4, "четверг\\p{L}*|чт|giovedi|giovedì"],
  [5, "пятниц\\p{L}*|пт|venerdi|venerdì"],
  [6, "суббот\\p{L}*|сб|sabato"],
  [0, "воскресень\\p{L}*|вс|domenica"],
];
const WEEKDAY_RE = WEEKDAYS.map(([d, ws]) => [d, new RegExp(`${L}(?:${ws})${R}`, "u")] as const);

export function weekendDates(today: string): string[] {
  const d = dow(today);
  if (d === 6) return [today, addDays(today, 1)]; // Saturday: Sat + Sun
  if (d === 0) return [today]; // Sunday: Saturday is over, only today is left
  const sat = addDays(today, 6 - d);
  return [sat, addDays(sat, 1)];
}
export const dayOf = (date: string, today: string): Day =>
  date === today ? { kind: "day", date, label: "today" } : date === addDays(today, 1) ? { kind: "day", date, label: "tomorrow" } : { kind: "day", date, label: "date" };

export const weekDates = (today: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(today, i)); // today + the next 6 days

// Returns the requested day, or null if the text names none.
export function parseDay(text: string, today: string): Day | null {
  const t = norm(text);
  const m = t.match(/(?<!\d)(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?(?!\d)/);
  if (m) {
    const [d, mo] = [+m[1], +m[2]];
    const explicit = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
    const y0 = +today.slice(0, 4);
    for (const y of explicit ? [explicit] : [y0, y0 + 1]) {
      if (!validDate(y, mo, d)) continue;
      const k = keyOf(y, mo, d);
      if (explicit || k >= today) return dayOf(k, today); // without a year: the next such date
    }
    return null;
  }
  if (new RegExp(`${L}(?:послезавтра|dopodomani)${R}`, "u").test(t)) return dayOf(addDays(today, 2), today);
  if (new RegExp(`${L}(?:завтра|domani|tomorrow)${R}`, "u").test(t)) return dayOf(addDays(today, 1), today);
  if (new RegExp(`${L}(?:сегодня|oggi|today)${R}`, "u").test(t)) return dayOf(today, today);
  if (new RegExp(`${L}(?:выходн\\p{L}*|weekend|fine settimana)${R}`, "u").test(t)) return { kind: "weekend", dates: weekendDates(today) };
  if (new RegExp(`${L}(?:недел[юеи]|week|settimana)${R}`, "u").test(t)) return { kind: "week", dates: weekDates(today) };
  for (const [d, re] of WEEKDAY_RE)
    if (re.test(t)) {
      const ahead = (d - dow(today) + 7) % 7; // "в пятницу" on a Friday = today
      return dayOf(addDays(today, ahead), today);
    }
  return null;
}

// ---- intent words for free text
const INTENT = /событи|афиш|куда сход|что делать|eventi|evento|cosa fare|\bevents?\b/u;
export const hasIntent = (text: string) => INTENT.test(norm(text));

// Commands parseMessage has a case for. src/bot/commands.ts refuses to register anything outside this list;
// query.test.ts checks the list against the switch below (every name here is parsed as known, anything else is `unknown`).
export const PUBLIC_COMMANDS_HANDLED = ["events", "today", "tomorrow", "weekend", "suggest", "myevents", "forget", "start", "help"] as const;

// ---- the message itself
export function parseMessage(raw: string, ctx: ParseCtx): Parsed {
  if (ctx.chatType === "channel") return { action: "ignore" };
  const text = raw.trim();
  if (!text) return { action: "ignore" };
  const priv = ctx.chatType === "private";
  const bot = ctx.botUsername?.replace(/^@/, "").toLowerCase();

  const cmd = text.match(/^\/([a-zA-Z_]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/);
  if (cmd) {
    const [, name, target, args = ""] = cmd;
    if (target && bot && target.toLowerCase() !== bot) return { action: "ignore" }; // meant for another bot
    const city = parseCity(args) ?? "parma";
    switch (name.toLowerCase()) {
      case "events": {
        if (!args.trim()) return { action: "answer", city, day: dayOf(ctx.today, ctx.today) };
        const day = parseDay(args, ctx.today);
        // "/events milano" = city only, today. Anything else we cannot read gets the help text.
        if (day) return { action: "answer", city, day };
        return parseCity(args) && !args.replace(CITY_RE_ANY, "").trim() ? { action: "answer", city, day: dayOf(ctx.today, ctx.today) } : { action: "help" };
      }
      case "today":
        return { action: "answer", city, day: dayOf(ctx.today, ctx.today) };
      case "tomorrow":
        return { action: "answer", city, day: dayOf(addDays(ctx.today, 1), ctx.today) };
      case "weekend":
        return { action: "answer", city, day: { kind: "weekend", dates: weekendDates(ctx.today) } };
      case "forget":
        return priv ? { action: "forget" } : { action: "ignore" };
      case "suggest": // guided flows live in suggest.ts; handleUpdate routes these before handlePublic
      case "myevents":
        return priv ? { action: "flow", name: name.toLowerCase() as "suggest" | "myevents" } : { action: "ignore" };
      case "start":
      case "help":
        return priv ? { action: "help" } : { action: "ignore" };
      default:
        return priv ? { action: "help", unknown: true } : { action: "ignore" }; // other commands (admin ones are handled before)
    }
  }

  // Free text. Groups: only when the bot is mentioned (privacy mode: never react to general chat).
  let body = text;
  if (!priv) {
    const mention = bot ? new RegExp(`@${bot}${R}`, "iu") : null;
    if (!mention || !mention.test(text)) return { action: "ignore" };
    body = text.replace(new RegExp(`@${bot}${R}`, "giu"), " ");
  }
  if (!hasIntent(body)) return { action: "help" };
  return { action: "answer", city: parseCity(body) ?? "parma", day: parseDay(body, ctx.today) ?? dayOf(ctx.today, ctx.today) };
}
const CITY_RE_ANY = new RegExp(`${L}(?:${CITY_WORDS.flatMap(([, w]) => w).join("|")})${R}`, "giu");


// ---- the /events flow: which of city / day / type did the person already tell us?
export type TypeChoice = ActivityId | "all";
export type FlowQuery = { city: City | null; day: Day | null; type: TypeChoice | null };
const TYPE_WORDS: [ActivityId, string][] = [
  ["cafe", "кафе|кофе|кофейн\\p{L}*|bar|caffe|caffè"],
  ["walk", "прогулк\\p{L}*|гулять|погулять|passeggiata"],
  ["theater", "театр\\p{L}*|музе\\p{L}*|выставк\\p{L}*|teatro|museo|mostr\\p{L}*"],
  ["cinema", "кино|фильм\\p{L}*|cinema|film"],
  ["board_games", "настолк\\p{L}*|настольн\\p{L}*|board games?|giochi da tavolo"],
  ["sport", "спорт\\p{L}*|sport"],
  ["club", "клуб\\p{L}*|дискотек\\p{L}*|танц\\p{L}*|club|discoteca"],
];
const TYPE_RE = TYPE_WORDS.map(([t, ws]) => [t, new RegExp(`${L}(?:${ws})${R}`, "u")] as const);
export function parseType(text: string): ActivityId | null {
  const t = norm(text);
  for (const [id, re] of TYPE_RE) if (re.test(t)) return id;
  return null;
}

/**
 * For a message parseMessage would answer: what it already names. Missing city or day makes the flow start at that step.
 * /today /tomorrow /weekend preselect the day and still ask for the type; /events and free text that name city and day
 * go straight to the result (type "all" unless a type word is present).
 */
export function parseEventsQuery(raw: string, ctx: ParseCtx): FlowQuery | null {
  if (parseMessage(raw, ctx).action !== "answer") return null;
  const text = raw.trim();
  const cmd = text.match(/^\/([a-zA-Z_]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/);
  const bot = ctx.botUsername?.replace(/^@/, "").toLowerCase();
  const name = cmd ? cmd[1].toLowerCase() : null;
  const body = cmd ? (cmd[3] ?? "") : bot ? text.replace(new RegExp(`@${bot}${R}`, "giu"), " ") : text;
  const city = parseCity(body);
  const type = parseType(body);
  let day: Day | null = null;
  if (name === "today") day = dayOf(ctx.today, ctx.today);
  else if (name === "tomorrow") day = dayOf(addDays(ctx.today, 1), ctx.today);
  else if (name === "weekend") day = { kind: "weekend", dates: weekendDates(ctx.today) };
  else day = parseDay(body, ctx.today);
  const shortcut = name === "today" || name === "tomorrow" || name === "weekend";
  const complete = !!city && !!day;
  return { city, day, type: type ?? (shortcut ? null : name === "events" ? (complete ? "all" : null) : "all") };
}
