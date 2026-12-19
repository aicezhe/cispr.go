// Sub-groups of the places of one app type. Adding a group, or groups for another type, is a change to this data only.
// A place belongs to the group whose kindDetails contain its kind_detail; anything else (null, unknown) goes to «Другое», shown only when it has places.
import type { ActivityId } from "../events/typeMap.ts";
import type { Env } from "../events/types.ts";

export type Group = { key: string; emoji: string; label: string; kindDetails: string[] };
export const OTHER_GROUP: Group = { key: "other", emoji: "📍", label: "Другое", kindDetails: [] };
export const GROUP_THRESHOLD = 8; // more places than this in a city: the group step is shown; 8 or fewer: straight to the list
export const PAGE_SIZE = 5;
/** Groups that are worth a group screen even in a small city (a list of 6 places with a church among them is still easier to read split). */
export const ALWAYS_GROUP_KINDS: Partial<Record<ActivityId, string[]>> = { walk: ["church"] };

export const GROUPS: Partial<Record<ActivityId, Group[]>> = {
  walk: [
    { key: "parks", emoji: "🌳", label: "Парки и сады", kindDetails: ["park"] },
    { key: "routes", emoji: "🚶", label: "Маршруты", kindDetails: ["route"] },
    { key: "spots", emoji: "🌄", label: "Каналы, площади, виды", kindDetails: ["canal", "square", "viewpoint"] },
    { key: "churches", emoji: "⛪", label: "Церкви", kindDetails: ["church"] },
  ],
};
/** Env flag that switches the groups of a type on. Types not listed here are always on. */
export const GROUPS_FLAG: Partial<Record<ActivityId, string>> = {};

/** The venues.type a type's places are stored under. */
export const VENUE_TYPE_OF: Partial<Record<ActivityId, string>> = { walk: "walk" };

/** Russian names of the kinds, shown on cards. */
export const KIND_LABELS: Record<string, string> = { park: "парк", route: "маршрут", viewpoint: "смотровая точка", canal: "каналы и набережные", square: "площадь", church: "церковь" };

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
