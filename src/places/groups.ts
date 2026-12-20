// Sub-groups of the places of one app type (a flat list of 40 cafés is too long). Adding a group, or groups for another type, is a change to this data only.
// A place belongs to the group whose kindDetails contain its kind_detail; anything else (null, unknown) goes to «Другое», shown only when it has places.
import type { ActivityId } from "../events/typeMap.ts";
import type { Env } from "../events/types.ts";

export type Group = { key: string; emoji: string; label: string; kindDetails: string[] };
export const OTHER_GROUP: Group = { key: "other", emoji: "📍", label: "Другое", kindDetails: [] };
export const GROUP_THRESHOLD = 8; // more places than this in a city: the group step is shown; 8 or fewer: straight to the list
export const PAGE_SIZE = 5;

/** Groups worth a group screen even in a small city (a list of 6 places with a church among them is still easier to read split). */
export const ALWAYS_GROUP_KINDS: Partial<Record<ActivityId, string[]>> = { walk: ["church"] };

export const GROUPS: Partial<Record<ActivityId, Group[]>> = {
  sport: [
    { key: "cus", emoji: "🎓", label: "Университетский спорт (CUS)", kindDetails: ["university_cus"] },
    { key: "climb", emoji: "🧗", label: "Скалодромы", kindDetails: ["climbing"] },
    { key: "run", emoji: "🏃", label: "Беговые клубы", kindDetails: ["run_club"] },
    { key: "racket", emoji: "🎾", label: "Теннис, падел и сквош", kindDetails: ["tennis", "padel", "squash"] },
    { key: "dance", emoji: "💃", label: "Танцы", kindDetails: ["dance"] },
    { key: "cue", emoji: "🎱", label: "Бильярд и боулинг", kindDetails: ["billiards", "bowling"] },
    { key: "martial", emoji: "🥋", label: "Единоборства", kindDetails: ["martial_arts"] },
    { key: "swim", emoji: "🏊", label: "Плавание", kindDetails: ["swimming"] },
    { key: "team", emoji: "🏀", label: "Командные игры", kindDetails: ["team"] },
    { key: "yoga", emoji: "🧘", label: "Йога и пилатес", kindDetails: ["yoga_pilates"] },
  ], // kind «facility» (and an unknown kind) lands in «Другое»
  theater: [
    { key: "museums", emoji: "🏛", label: "Музеи", kindDetails: ["museum", "university_museum"] },
    { key: "galleries", emoji: "🖼", label: "Галереи и дворцы", kindDetails: ["gallery", "palace"] },
    { key: "theatres", emoji: "🎭", label: "Театры", kindDetails: ["theatre"] },
    { key: "churches", emoji: "⛪", label: "Церкви", kindDetails: ["church"] },
  ],
  walk: [
    { key: "parks", emoji: "🌳", label: "Парки и сады", kindDetails: ["park"] },
    { key: "routes", emoji: "🚶", label: "Маршруты", kindDetails: ["route"] },
    { key: "spots", emoji: "🌄", label: "Каналы, площади, виды", kindDetails: ["canal", "square", "viewpoint"] },
    { key: "churches", emoji: "⛪", label: "Церкви", kindDetails: ["church"] },
  ],
  cafe: [
    { key: "coffee", emoji: "☕", label: "Кофе и завтраки", kindDetails: ["coffee_roaster", "coffee", "bakery", "brunch"] },
    { key: "bars", emoji: "🍷", label: "Аперитив и бары", kindDetails: ["wine_bar", "cocktail_bar", "pub", "aperitivo"] },
    { key: "food", emoji: "🍝", label: "Рестораны и траттории", kindDetails: ["trattoria", "restaurant", "pizzeria"] },
  ],
  club: [
    { key: "disco", emoji: "🪩", label: "Дискотеки", kindDetails: ["disco", "restaurant_disco", "dinner_club"] },
    { key: "live", emoji: "🎸", label: "Живая музыка", kindDetails: ["live", "jazz"] },
    { key: "arci", emoji: "🎟", label: "Клубы Arci", kindDetails: ["arci", "cultural_center"] },
    { key: "techno", emoji: "🔊", label: "Техно", kindDetails: ["techno"] },
  ],
};
/** Env flag that switches the groups of a type on. Types not listed here are always on. */
export const GROUPS_FLAG: Partial<Record<ActivityId, string>> = {};

/** Russian names of the café kinds (chosen by hand in /suggest, shown on cards, and the list of valid café kinds). The other types keep theirs next to their seeders. */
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
/** Does the place list of this type open on the group screen? The type has groups and the city has many places (or a kind that always wants them). */
export function needsGroups(type: string, kinds: (string | null)[], env: Env = {}): boolean {
  const always = ALWAYS_GROUP_KINDS[type as ActivityId] ?? [];
  return groupsFor(type, env).length > 0 && (kinds.length > GROUP_THRESHOLD || kinds.some((k) => !!k && always.includes(k)));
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
