// Wording of a meetup: the ACTIVITY TYPE (what we do) and the MEETING PLACE (where we meet) are two independent fields.
// Neither is derived from the other, and they are never merged into one string. Pure functions, no imports at run time.
import type { ActivityId } from "./data";

// "Идём ..." phrases. They describe the type only.
export const TYPE_PHRASE: Record<ActivityId, string> = {
  cafe: "в кафе",
  theater: "в театр или музей",
  walk: "на прогулку",
  cinema: "в кино",
  board_games: "поиграть в настолки",
  sport: "на спорт",
  club: "в клуб",
  trip: "в поездку",
};

/** Line 1 of a meetup without a title of its own: the type phrase only, e.g. "Идём в кафе". */
export const defaultTitle = (type: ActivityId) => `Идём ${TYPE_PHRASE[type]}`;
export const titleOf = (title: string | null | undefined, type: ActivityId) => title?.trim() || defaultTitle(type);

/**
 * Old meetups may have a place text that starts with "<Type>: " (the old display format, e.g. "Кафе: Pascucci").
 * Strip that prefix for display only; the stored text is never changed. Only the meetup's own type label counts, and
 * only at the very start: the same word anywhere else in the place is kept ("Кафе: Кафе Рома" -> "Кафе Рома").
 */
export function displayPlace(place: string, typeLabel: string): string {
  const t = place.trim();
  const prefix = `${typeLabel}:`;
  if (t.length > prefix.length && t.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase()) {
    const rest = t.slice(prefix.length).trim();
    if (rest) return rest;
  }
  return t;
}

export const PLACE_LABEL = "Место встречи";
/** Line 2: "Место встречи: <place>" and nothing else. */
export const placeLine = (place: string, typeLabel: string) => `${PLACE_LABEL}: ${displayPlace(place, typeLabel)}`;

/** The text of an invitation message. */
export function invitationText(o: { inviterName: string; title: string | null; type: ActivityId; typeLabel: string; place: string; when: string }): string {
  return `${o.inviterName} приглашает на встречу\n«${titleOf(o.title, o.type)}»\n${placeLine(o.place, o.typeLabel)}\n${o.when}`;
}
