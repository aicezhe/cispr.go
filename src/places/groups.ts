// Sub-groups of the places of one app type (a flat list of 40 cafés is too long). Adding a group, or groups for another type, is a change to this data only.
// A place belongs to the group whose kindDetails contain its kind_detail; anything else (null, unknown) goes to «Другое», shown only when it has places.
import type { ActivityId } from "../events/typeMap.ts";
import type { Env } from "../events/types.ts";

export type Group = { key: string; emoji: string; label: string; kindDetails: string[] };
export const OTHER_GROUP: Group = { key: "other", emoji: "📍", label: "Другое", kindDetails: [] };
export const GROUP_THRESHOLD = 8; // more places than this in a city: the group step is shown; 8 or fewer: straight to the list
export const PAGE_SIZE = 5;

export const GROUPS: Partial<Record<ActivityId, Group[]>> = {
  cafe: [
    { key: "coffee", emoji: "☕", label: "Кофе и завтраки", kindDetails: ["coffee_roaster", "coffee", "bakery", "brunch"] },
    { key: "bars", emoji: "🍷", label: "Аперитив и бары", kindDetails: ["wine_bar", "cocktail_bar", "pub", "aperitivo"] },
    { key: "food", emoji: "🍝", label: "Рестораны и траттории", kindDetails: ["trattoria", "restaurant"] },
    { key: "pizza", emoji: "🍕", label: "Пицца", kindDetails: ["pizzeria"] },
  ],
  // ready, but off: the club flow does not use groups until GROUPS_CLUBS=true
  club: [
    { key: "disco", emoji: "🪩", label: "Дискотеки", kindDetails: ["disco", "restaurant_disco", "dinner_club"] },
    { key: "live", emoji: "🎸", label: "Живая музыка", kindDetails: ["live", "jazz"] },
    { key: "arci", emoji: "🎟", label: "Клубы Arci", kindDetails: ["arci", "cultural_center"] },
    { key: "techno", emoji: "🔊", label: "Техно", kindDetails: ["techno"] },
  ],
};
/** Env flag that switches the groups of a type on. Types not listed here are always on. */
export const GROUPS_FLAG: Partial<Record<ActivityId, string>> = { club: "GROUPS_CLUBS" };

/** The venues.type a type's places are stored under (the others have no place list of their own). */
export const VENUE_TYPE_OF: Partial<Record<ActivityId, string>> = { cafe: "cafe", club: "club" };

/** Russian names of the kinds that are chosen by hand in /suggest and shown on cards. */
export const KIND_LABELS: Record<string, string> = {
  coffee_roaster: "обжарка кофе", coffee: "кофейня", bakery: "пекарня", brunch: "бранч",
  wine_bar: "винный бар", cocktail_bar: "коктейль-бар", pub: "паб", aperitivo: "аперитив-бар",
  trattoria: "траттория", restaurant: "ресторан", pizzeria: "пиццерия",
};

export function groupsFor(type: string | null | undefined, env: Env = {}): Group[] {
  const gs = GROUPS[type as ActivityId];
  if (!gs) return [];
  const flag = GROUPS_FLAG[type as ActivityId];
  return flag && String(env[flag]).trim().toLowerCase() !== "true" ? [] : gs;
}
export function groupOf(type: string, kindDetail: string | null | undefined, env: Env = {}): Group {
  return groupsFor(type, env).find((g) => !!kindDetail && g.kindDetails.includes(kindDetail)) ?? OTHER_GROUP;
}
export type GroupCount = { group: Group; count: number };
/** Counts per group, in the config's order; «Другое» last and only when it has places. */
export function countGroups(type: string, kinds: (string | null)[], env: Env = {}): GroupCount[] {
  const gs = groupsFor(type, env);
  const out = [...gs, OTHER_GROUP].map((group) => ({ group, count: 0 }));
  for (const k of kinds) out.find((x) => x.group.key === groupOf(type, k, env).key)!.count++;
  return out.filter((x) => x.count > 0);
}
