// The place list of an activity type in the bot, one mechanism for every type (cafés, cinemas, walks, board games, ...).
// The usual answer of the type («Готовые встречи» / the events) is always the default; when the city has places of the type
// the answer carries one extra button (PLACE_TYPES[type].button) that opens the places.
//   places opened -> group screen (the type has groups and the city has more than GROUP_THRESHOLD places) -> the group's cards, 5 per page
// Callback data (all handled by the flow):  f:g:pl  open the places   f:g:<group key | all | other>  a group is chosen
//                                           f:g:gb  back to the groups  f:g:b  back to the usual answer   f:p  next page
// Flow state (st.group): null = the usual answer, "pl" = places opened, "g:<key>" = a group chosen.
// Adding a type = one entry in PLACE_TYPES (+ its groups in groups.ts); no grouping or paging code per type.
import type { Queryable } from "../events/db.ts";
import { KIND_LABEL as CLUB_KIND_LABEL } from "../events/clubs.ts";
import { CINEMA_KIND_LABEL } from "../events/cinemas.ts";
import { BG_KIND_LABEL, BG_NOT_PLAY } from "../events/boardgames.ts";
import { SPORT_KIND_LABEL } from "../events/sports.ts";
import { WALK_KIND_LABEL } from "../events/walks.ts";
import { CITY_NOMINATIVE, MEMBERS_ONLY_LABEL, OUTSIDE_CITY_LABEL, esc } from "../events/format.ts";
import type { Button } from "../events/tg.ts";
import type { ActivityId } from "../events/typeMap.ts";
import type { City, Env } from "../events/types.ts";
import { KIND_LABELS, OTHER_GROUP, PAGE_SIZE, countGroups, groupOf, groupsFor, needsGroups, type Group } from "./groups.ts";

export type Place = { id: string; name: string; address: string | null; website: string | null; kind_detail: string | null; suggested_by: string | null; format?: string[]; start_point?: string | null; free?: boolean | null; outside_city?: boolean; members_only?: boolean };
export const FORMAT_RU: Record<string, string> = { coffee: "кофе", breakfast: "завтраки", lunch: "обед", dinner: "ужин", aperitivo: "аперитив", dessert: "десерты" };

const link = (url: string, text: string) => `🔗 <a href="${esc(url).replace(/"/g, "&quot;")}">${text}</a>`;
/** A search link built from the venue's own data; nothing is fetched. */
export const mapUrl = (c: { name: string; address?: string | null }, city: City) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([c.name, c.address, CITY_NOMINATIVE[city]].filter(Boolean).join(", "))}`;
/** A plain maps search for "<name>, <city>" (nothing is fetched, no coordinates are stored). */
export const nameMapUrl = (name: string, city: City) => mapUrl({ name }, city);
const mapLine = (c: { name: string; address?: string | null }, city: City) => `🗺 <a href="${esc(mapUrl(c, city)).replace(/"/g, "&quot;")}">Карта</a>`;
const siteLine = (w: string | null) => (w && /^https:\/\//.test(w) ? link(w, "Сайт") : "");
const lines = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join("\n");

type PlaceType = {
  venueType: string | string[]; // venues.type of the type's places (several types can make one list)
  kindColumn?: string;   // the venues column that holds the kind (default kind_detail; museums and theatres use their own type)
  emoji: string;         // the card's emoji when the place has no group of its own
  button: string;        // the extra button on the usual answer
  kinds: Record<string, string>; // kind_detail -> Russian name
  title: string;         // «<emoji> <title> · <city>» above the cards
  adminTitle?: string;   // the title in /venues <type> <city> (default: title)
  back: string;          // the way back to the usual answer
  extra?: string[];      // venues columns besides the common ones
  order?: string;        // ORDER BY
  headNote?: (places: Place[]) => string[]; // an extra line in /venues <type> <city>
  card: (p: Place & Record<string, unknown>, city: City, env: Env) => string;
};

// What the kind means, so every card says what sort of place it is (a definition of the kind, not a claim about the venue)
const KIND_DESC: Record<string, string> = {
  coffee_roaster: "обжарка кофе — обжаривают и продают кофе", coffee: "кофейня — кофе и напитки", bakery: "пекарня — выпечка и хлеб", brunch: "бранч — поздний завтрак",
  wine_bar: "винный бар — вино и закуски", cocktail_bar: "коктейль-бар — коктейли", pub: "паб — пиво и закуски", aperitivo: "аперитив-бар — напитки и закуски перед ужином",
  trattoria: "траттория — простая итальянская кухня", restaurant: "ресторан — полноценные обеды и ужины", pizzeria: "пиццерия — пицца",
};

export const PLACE_TYPES: Partial<Record<ActivityId, PlaceType>> = {
  cafe: {
    venueType: "cafe", emoji: "☕", kinds: KIND_LABELS, button: "☕ Кафе и бары", title: "Кафе и бары", back: "‹ К встречам", extra: ["format"],
    card: (p, _city, env) => {
      const g = groupOf("cafe", p.kind_detail, env);
      const kind = p.kind_detail ? KIND_DESC[p.kind_detail] ?? KIND_LABELS[p.kind_detail] ?? null : null;
      const fmt = (p.format ?? []).map((f) => FORMAT_RU[f] ?? f).join(", ");
      const sub = [kind, fmt].filter(Boolean).join(" · ");
      return lines(`${g.key === OTHER_GROUP.key ? "☕" : g.emoji} <b>${esc(p.name)}</b>`, sub && esc(sub), p.address && `📍 ${esc(p.address)}`, p.website && esc(p.website), p.suggested_by && "👥 от участников");
    },
  },
  cinema: {
    venueType: "cinema", emoji: "🎬", kinds: CINEMA_KIND_LABEL, button: "🎬 Кинотеатры", title: "Кинотеатры", back: "‹ К афише",
    card: (p, city) => {
      const kind = p.kind_detail ? CINEMA_KIND_LABEL[p.kind_detail] ?? null : null;
      return lines(`🎬 <b>${esc(p.name)}</b>`, kind && esc(kind), p.address && `📍 ${esc(p.address)}`, siteLine(p.website), mapLine(p, city), p.suggested_by && "👥 от участников");
    },
  },
};

// Museums, galleries, palaces and theatres of a city: one list, the kind is the venue's own type
const THEATER_KIND_LABEL: Record<string, string> = { museum: "музей", university_museum: "университетский музей", gallery: "галерея", palace: "дворец", theatre: "театр", church: "церковь" };
PLACE_TYPES.theater = {
  venueType: ["museum", "university_museum", "gallery", "palace", "theatre", "church"], kindColumn: "type", emoji: "🎭", kinds: THEATER_KIND_LABEL, button: "🎭 Театры и музеи", title: "Театры и музеи", adminTitle: "Театры и музеи", back: "‹ К афише",
  card: (p, city) => lines(`<b>${esc(p.name)}</b>`, p.kind_detail && esc(THEATER_KIND_LABEL[p.kind_detail] ?? p.kind_detail), p.address && esc(p.address), siteLine(p.website),
    `<a href="${esc(mapUrl(p, city)).replace(/"/g, "&quot;")}">Карта</a>`, p.suggested_by && "от участников"),
};

PLACE_TYPES.club = {
  venueType: "club", emoji: "🪩", kinds: CLUB_KIND_LABEL, button: "🪩 Клубы", title: "Клубы", adminTitle: "Клубы", back: "‹ К афише", extra: ["outside_city", "members_only"],
  // a plain card: no id, no emoji (the emoji is in the heading only)
  card: (p, city) => {
    const kind = p.kind_detail ? CLUB_KIND_LABEL[p.kind_detail as keyof typeof CLUB_KIND_LABEL] ?? null : null;
    const tags = [kind, p.members_only ? MEMBERS_ONLY_LABEL : "", p.outside_city ? OUTSIDE_CITY_LABEL : ""].filter(Boolean).join(" · ");
    return lines(`<b>${esc(p.name)}</b>`, tags && esc(tags), p.address && esc(p.address), siteLine(p.website), `<a href="${esc(mapUrl(p, city)).replace(/"/g, "&quot;")}">Карта</a>`, p.suggested_by && "от участников");
  },
};

PLACE_TYPES.walk = {
  venueType: "walk", emoji: "🌳", adminTitle: "Прогулки", kinds: WALK_KIND_LABEL, button: "🌳 Места для прогулок", title: "Места для прогулок", back: "‹ К афише", extra: ["start_point", "free"],
  headNote: (ps) => [`Без стартовой точки: ${ps.filter((p) => !p.start_point).length}`],
  // a church's start point is its address and nothing is said about the price; «бесплатно» only when free is true
  card: (p, city, env) => {
    const g = groupOf("walk", p.kind_detail, env);
    const kind = p.kind_detail ? WALK_KIND_LABEL[p.kind_detail] ?? null : null;
    return lines(`${g.key === OTHER_GROUP.key ? "🌳" : g.emoji} <b>${esc(p.name)}</b>`, kind && esc(kind), p.start_point && `${p.kind_detail === "church" ? "📍" : "Старт:"} ${esc(p.start_point)}`, p.free === true && "бесплатно",
      `🗺 <a href="${esc(nameMapUrl(p.name, city)).replace(/"/g, "&quot;")}">Карта</a>`, p.suggested_by && "👥 от участников");
  },
};

PLACE_TYPES.board_games = {
  venueType: "boardgames", emoji: "🎲", adminTitle: "Настолки", kinds: BG_KIND_LABEL, button: "🎲 Где играть", title: "Где играть", back: "‹ К встречам", extra: ["outside_city"],
  order: "outside_city, COALESCE(kind_detail IN ('library', 'shop'), false), lower(name)", // a city's own play places first, libraries and shops last
  // a library or a shop is not a place to play: it says so
  card: (p, city) => {
    const kind = p.kind_detail ? BG_KIND_LABEL[p.kind_detail] ?? null : null;
    const notPlay = !!p.kind_detail && BG_NOT_PLAY.includes(p.kind_detail);
    const tags = [kind, notPlay ? "не место для игры" : "", p.outside_city ? "за городом" : ""].filter(Boolean).join(" · ");
    return lines(`🎲 <b>${esc(p.name)}</b>`, tags && esc(tags), p.address && `📍 ${esc(p.address)}`, siteLine(p.website), `🗺 <a href="${esc(nameMapUrl(p.name, city)).replace(/"/g, "&quot;")}">Карта</a>`, p.suggested_by && "👥 от участников");
  },
};

PLACE_TYPES.sport = {
  venueType: "sport", emoji: "🏅", adminTitle: "Спорт", kinds: SPORT_KIND_LABEL, button: "🏅 Секции и клубы", title: "Секции и клубы", back: "‹ К встречам", extra: ["outside_city", "members_only"],
  card: (p, city, env) => {
    const g = groupOf("sport", p.kind_detail, env);
    const kind = p.kind_detail ? SPORT_KIND_LABEL[p.kind_detail] ?? null : null;
    const tags = [kind, p.outside_city ? "за городом" : "", p.members_only ? "возможно, только для членов клуба" : ""].filter(Boolean).join(" · ");
    return lines(`${g.key === OTHER_GROUP.key ? "🏅" : g.emoji} <b>${esc(p.name)}</b>`, tags && esc(tags), p.address && `📍 ${esc(p.address)}`, siteLine(p.website), `🗺 <a href="${esc(nameMapUrl(p.name, city)).replace(/"/g, "&quot;")}">Карта</a>`, p.suggested_by && "👥 от участников");
  },
};

export const placeTypeOf = (type: string | null | undefined): PlaceType | null => PLACE_TYPES[type as ActivityId] ?? null;
export const isPlaceType = (type: string | null | undefined): type is ActivityId => !!placeTypeOf(type);

export async function loadPlaces(q: Queryable, city: City, type: ActivityId): Promise<Place[]> {
  const t = placeTypeOf(type);
  if (!t) return [];
  const cols = ["id", "name", "address", "website", `${t.kindColumn ?? "kind_detail"} AS kind_detail`, "suggested_by", ...(t.extra ?? [])].join(", ");
  return (await q.query(`SELECT ${cols} FROM venues WHERE city = $1 AND type = ANY($2::text[]) ORDER BY ${t.order ?? "lower(name)"}`, [city, [t.venueType].flat()])).rows;
}
export async function hasPlaces(q: Queryable, city: City, type: string | null | undefined): Promise<boolean> {
  const t = placeTypeOf(type);
  return !!t && (await q.query("SELECT 1 FROM venues WHERE city = $1 AND type = ANY($2::text[]) LIMIT 1", [city, [t.venueType].flat()])).rows.length > 0;
}
/** The rows under the usual answer: the groups of the type's places right there (no extra step to «open the places»), or one button when the list is short. */
export async function inlinePlaceRows(q: Queryable, city: City, type: string | null | undefined, env: Env = {}): Promise<Button[][]> {
  const t = placeTypeOf(type);
  if (!t) return [];
  const places = await loadPlaces(q, city, type as ActivityId);
  if (!places.length) return [];
  const kinds = places.map((p) => p.kind_detail);
  if (!needsGroups(type as ActivityId, kinds, env)) return [[{ text: `${t.button} · ${places.length}`, callback_data: "f:g:pl" }]];
  return [...countGroups(type as ActivityId, kinds, env).map(({ group: g, count }) => [{ text: `${g.emoji} ${g.label} · ${count}`, callback_data: `f:g:${g.key}` }]), [{ text: `Все · ${places.length}`, callback_data: "f:g:all" }]];
}
/** The extra button of the usual answer: opens the places of the type. */
export const placesButton = (type: ActivityId): Button[] => [{ text: placeTypeOf(type)!.button, callback_data: "f:g:pl" }];

/** One place as a card. A missing address or website is simply not printed. */
export const placeCardHtml = (p: Place, type: ActivityId, env: Env = {}, city: City = "parma"): string => placeTypeOf(type)!.card(p as Place & Record<string, unknown>, city, env);

// ---- flow state of the places screen
export const PLACES_OPEN = "pl";
export const isPlacesState = (g: string | null | undefined): g is string => g === PLACES_OPEN || !!g?.startsWith("g:");
/** Is `key` a callback value of f:g:<key> that the flow accepts for this type? */
export const isGroupKey = (type: string, key: string, env: Env = {}) =>
  isPlaceType(type) && (key === PLACES_OPEN || key === "b" || key === "gb" || key === "all" || key === OTHER_GROUP.key || groupsFor(type, env).some((g: Group) => g.key === key));
/** The state that f:g:<key> leads to (null: back to the usual answer). */
export const stateAfter = (key: string): string | null => (key === "b" ? null : key === "gb" || key === PLACES_OPEN ? PLACES_OPEN : `g:${key}`);

export type PlacesView = { messages: string[]; buttons: Button[][]; step: "groups" | "list"; more: boolean };
const NAV: Button[] = [{ text: "Другой тип", callback_data: "f:b:t" }, { text: "Другой город", callback_data: "f:b:c" }];

/** What the bot shows for the opened places of «type» in «city». null: the city has none (the caller shows the usual answer). */
export async function placesView(q: Queryable, city: City, type: ActivityId, state: string, page: number, env: Env = {}): Promise<PlacesView | null> {
  const t = placeTypeOf(type);
  const places = t ? await loadPlaces(q, city, type) : [];
  if (!t || !places.length) return null;
  const title = `${t.emoji} <b>${esc(t.title)} · ${esc(CITY_NOMINATIVE[city])}</b>`;
  const counts = countGroups(type, places.map((p) => p.kind_detail), env);
  const grouped = needsGroups(type, places.map((p) => p.kind_detail), env);
  const chosenKey = state.startsWith("g:") ? state.slice(2) : null;
  if (grouped && !chosenKey) {
    const rows: Button[][] = counts.map(({ group: g, count }) => [{ text: `${g.emoji} ${g.label} · ${count}`, callback_data: `f:g:${g.key}` }]);
    rows.push([{ text: `Все · ${places.length}`, callback_data: "f:g:all" }], [{ text: t.back, callback_data: "f:g:b" }], NAV);
    return { messages: [`${title}\nМест: ${places.length}. Что ищем?`], buttons: rows, step: "groups", more: false };
  }
  const chosen = grouped && chosenKey && chosenKey !== "all" ? counts.find((c) => c.group.key === chosenKey)?.group ?? null : null;
  const shown = chosen ? places.filter((p) => groupOf(type, p.kind_detail, env).key === chosen.key) : places;
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const p = Math.min(Math.max(page, 0), pages - 1);
  const head = `${title}${chosen ? ` · ${chosen.emoji} ${esc(chosen.label)}` : ""}${pages > 1 ? ` (${p + 1}/${pages})` : ""}`;
  const cards = shown.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE).map((x) => placeCardHtml(x, type, env, city));
  const more = p < pages - 1;
  return {
    messages: [[head, ...cards.flatMap((c) => ["", c])].join("\n")],
    buttons: [...(more ? [[{ text: "Показать ещё", callback_data: "f:p" }]] : []), ...(grouped ? [[{ text: "‹ К разделам", callback_data: "f:g:gb" }]] : []), [{ text: t.back, callback_data: "f:g:b" }], NAV],
    step: "list", more,
  };
}
