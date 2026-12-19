// The activity types of the app (same seven as src/lib/data.ts and the activity_type enum) -> the event category used by
// digest, bot queries and the app. The submission forms (bot /suggest, Mini App) offer exactly these types.
import type { Category } from "./types.ts";

export type ActivityId = "theater" | "walk" | "cinema" | "cafe" | "sport" | "board_games" | "club";

export const SUBMIT_TYPES: { id: ActivityId; label: string; category: Category }[] = [
  { id: "cafe", label: "Кафе", category: "other" },
  { id: "theater", label: "Театр и музеи", category: "theater" },
  { id: "walk", label: "Прогулка", category: "other" },
  { id: "cinema", label: "Кино", category: "cinema" },
  { id: "board_games", label: "Настолки", category: "other" },
  { id: "sport", label: "Спорт", category: "sport" },
  { id: "club", label: "Клуб", category: "club" },
];

// A venue of this type (venues.type) is shown and filtered under this activity of the app (club -> «Клуб» 🪩).
export const VENUE_TYPE_ACTIVITY: Record<string, ActivityId> = { club: "club", cafe: "cafe", cinema: "cinema", walk: "walk", boardgames: "board_games", sport: "sport" };
export const activityForVenueType = (venueType: string | null | undefined): ActivityId | null => (venueType ? VENUE_TYPE_ACTIVITY[venueType] ?? null : null);

export const isActivityId = (v: unknown): v is ActivityId => SUBMIT_TYPES.some((t) => t.id === v);
export const categoryForActivity = (id: ActivityId): Category => SUBMIT_TYPES.find((t) => t.id === id)!.category;
export const activityLabelOf = (id: ActivityId): string => SUBMIT_TYPES.find((t) => t.id === id)!.label;

// What the bot's type filter ("Все" + the seven types) matches among scraped/submitted events.
// cafe, walk and board games have no event category: for them the bot shows meetups from "Готовые встречи" instead.
const FILTER_CATEGORIES: Record<ActivityId, Category[]> = {
  theater: ["theater", "exhibition"],
  cinema: ["cinema"],
  sport: ["sport"],
  club: ["club", "music"],
  cafe: [],
  walk: [],
  board_games: [],
};
export const categoriesForActivity = (id: ActivityId): Category[] => FILTER_CATEGORIES[id];
export const MEETUP_FALLBACK_TYPES: ActivityId[] = ["cafe", "walk", "board_games"];
