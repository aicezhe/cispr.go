// Shared (client + server) types and pure helpers. No data lives here any more:
// places and meetups come from the database through /api.
import { formatWhen, matchesSlot } from "./time";

export type ActivityId = "theater" | "walk" | "cinema" | "cafe" | "sport" | "board_games" | "club";
export type SlotId = "any" | "today" | "tomorrow" | "weekend";

// The same seven values as the activity_type enum in the database.
export const ACTIVITIES: { id: ActivityId; label: string; hint: string }[] = [
  { id: "cafe", label: "Кафе", hint: "Поболтать за чашкой" },
  { id: "theater", label: "Театр и музеи", hint: "Спектакли и выставки" },
  { id: "walk", label: "Прогулка", hint: "Неспешно по городу" },
  { id: "cinema", label: "Кино", hint: "Сеанс и обсуждение" },
  { id: "board_games", label: "Настолки", hint: "Партия-другая" },
  { id: "sport", label: "Спорт", hint: "Движение в компании" },
  { id: "club", label: "Клуб", hint: "Музыка и танцы" },
];

export const SLOTS: { id: SlotId; label: string }[] = [
  { id: "today", label: "Сегодня" },
  { id: "tomorrow", label: "Завтра" },
  { id: "weekend", label: "На выходных" },
  { id: "any", label: "Когда угодно" },
];

export const activityLabel = (id: ActivityId) => ACTIVITIES.find((a) => a.id === id)!.label;
export const isActivity = (v: unknown): v is ActivityId => ACTIVITIES.some((a) => a.id === v);

// ---- DTOs (what the API returns) ---------------------------------------------

export type Profile = {
  id: string;
  username: string | null;
  firstName: string;
  photoUrl: string | null;
  languageCode: string | null;
  bio: string | null;
};

export type Place = {
  id: string;
  name: string;
  address: string | null;
  website: string | null;
  lat: number | null;
  lon: number | null;
  startsAt: string | null; // null = permanent place, otherwise an event
};

export type Person = { id: string; firstName: string; username: string | null; photoUrl: string | null };

export type MeetupStatus = "open" | "full" | "cancelled" | "done";

export type Meetup = {
  id: string;
  activityType: ActivityId;
  title: string | null;
  description: string | null;
  scheduledAt: string; // ISO
  minPeople: number;
  maxPeople: number;
  status: MeetupStatus;
  creatorId: string;
  place: Place;
  participants: Person[];
  invitesCount: number; // friends brought along by participants (reserve seats)
  myInvites: string[]; // Telegram usernames I invited (only mine are ever sent to the client)
  joined: boolean; // is the current user a participant
  isCreator: boolean;
};

export const seatsTaken = (m: Meetup) => m.participants.length + m.invitesCount;
export const seatsFree = (m: Meetup) => Math.max(0, m.maxPeople - seatsTaken(m));
export const meetupTitle = (m: Meetup) => m.title?.trim() || `${activityLabel(m.activityType)}: ${m.place.name}`;

export const plural = (n: number, one: string, few: string, many: string) => {
  const a = Math.abs(n) % 100,
    b = a % 10;
  if (a > 10 && a < 20) return many;
  return b === 1 ? one : b > 1 && b < 5 ? few : many;
};
export const peopleLabel = (n: number) => `${n} ${plural(n, "человек", "человека", "человек")}`;
export const seatsLabel = (n: number) => `${n} ${plural(n, "место", "места", "мест")}`;

// ---- Search wizard -----------------------------------------------------------

export type Company = "solo" | "group";

export type Criteria = {
  activity: ActivityId | null;
  company: Company; // alone, or already planning with someone
  companions: string[]; // Telegram usernames (without @) of people already in your party
  people: number | null; // desired group size including you; null = any
  slot: SlotId;
  venue: string; // "any" | a place id | "custom"
  customPlace: string; // free text, used when venue === "custom"
};

export const EMPTY_CRITERIA: Criteria = {
  activity: null, company: "solo", companions: [], people: 4, slot: "any", venue: "any", customPlace: "",
};

export const partySize = (c: Criteria) => 1 + (c.company === "group" ? c.companions.length : 0);

export type Match = { meetup: Meetup; misses: string[] }; // misses = which wishes it does not satisfy

// Ranks meetups by how many wishes they satisfy. Done on the client: a city has few open meetups.
export function rank(meetups: Meetup[], c: Criteria): Match[] {
  const party = partySize(c);
  return meetups
    .map((meetup) => {
      const misses: string[] = [];
      if (seatsFree(meetup) < party) misses.push("не хватит мест на вашу компанию");
      if (c.people !== null && Math.abs(meetup.maxPeople - c.people) > 1) misses.push("другой размер группы");
      if (!matchesSlot(meetup.scheduledAt, c.slot)) misses.push("другое время");
      if (c.venue !== "any" && c.venue !== "custom" && meetup.place.id !== c.venue) misses.push("другое место");
      return { meetup, misses };
    })
    .sort((a, b) => a.misses.length - b.misses.length || a.meetup.scheduledAt.localeCompare(b.meetup.scheduledAt));
}

export { formatWhen };
