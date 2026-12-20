// Shared (client + server) types and pure helpers. No data lives here any more:
// places and meetups come from the database through /api.
import { formatWhen } from "./time";
import { displayPlace, titleOf } from "./meetupText";

export type ActivityId = "theater" | "walk" | "cinema" | "cafe" | "sport" | "board_games" | "club" | "trip";

// The same eight values as the activity_type enum in the database.
export const ACTIVITIES: { id: ActivityId; label: string; hint: string }[] = [
  { id: "cafe", label: "Кафе", hint: "Поболтать за чашкой" },
  { id: "theater", label: "Театр и музеи", hint: "Спектакли и выставки" },
  { id: "walk", label: "Прогулка", hint: "Неспешно по городу" },
  { id: "cinema", label: "Кино", hint: "Сеанс и обсуждение" },
  { id: "board_games", label: "Настолки", hint: "Партия-другая" },
  { id: "sport", label: "Спорт", hint: "Движение в компании" },
  { id: "club", label: "Клуб", hint: "Музыка и танцы" },
  { id: "trip", label: "Поездка в другой город", hint: "Съездим вместе" },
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
  canReceiveBotMessages: boolean; // the bot may write to this user (invitations by bot message)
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
  creator: Person;
  place: Place;
  participants: Person[];
  invitesCount: number; // friends brought along by participants (reserve seats)
  myInvites: string[]; // Telegram usernames I invited (only mine are ever sent to the client)
  joined: boolean; // is the current user a participant
  isCreator: boolean;
  isPrivate: boolean; // not listed in «Готовые встречи»; reached by invitation or link
  // An invitation addressed to me (from the "Пригласить" flow), if any.
  myInvitation: { status: "pending" | "accepted" | "declined"; inviter: string } | null;
};

export const seatsTaken = (m: Meetup) => m.participants.length + m.invitesCount;
export const seatsFree = (m: Meetup) => Math.max(0, m.maxPeople - seatsTaken(m));
// Type and place stay separate: the default title is the type phrase only, the place has its own line.
export const meetupTitle = (m: Meetup) => titleOf(m.title, m.activityType);
// The place as typed by the organizer (an old "<Type>: " prefix is hidden on display only).
export const meetupPlace = (m: Meetup) => displayPlace(m.place.name, activityLabel(m.activityType));

export const plural = (n: number, one: string, few: string, many: string) => {
  const a = Math.abs(n) % 100,
    b = a % 10;
  if (a > 10 && a < 20) return many;
  return b === 1 ? one : b > 1 && b < 5 ? few : many;
};
export const peopleLabel = (n: number) => `${n} ${plural(n, "человек", "человека", "человек")}`;
export const seatsLabel = (n: number) => `${n} ${plural(n, "место", "места", "мест")}`;

// ---- Meetup state helpers -------------------------------------------------------

// Upcoming = still going to happen. Everything else (past, cancelled) is history.
export const isUpcoming = (m: Meetup) => (m.status === "open" || m.status === "full") && new Date(m.scheduledAt).getTime() > Date.now();

export function statusLabel(m: Meetup): string {
  if (m.status === "cancelled") return "Отменена";
  if (m.status === "done" || new Date(m.scheduledAt).getTime() <= Date.now()) return "Прошла";
  return m.status === "full" ? "Группа собрана" : "Набор открыт";
}

export { formatWhen };
