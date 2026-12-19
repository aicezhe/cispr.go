// The place list of a type in the bot: group screen (when the city has more than GROUP_THRESHOLD places) -> the group's cards, 5 per page.
// Callback data: f:g:<group key | all>  (group chosen)   f:g:b  (back to the groups)   f:p  (next page, handled by the flow)
import type { Queryable } from "../events/db.ts";
import { CITY_PREPOSITIONAL, esc } from "../events/format.ts";
import type { Button } from "../events/tg.ts";
import { activityLabelOf, type ActivityId } from "../events/typeMap.ts";
import type { City, Env } from "../events/types.ts";
import { GROUP_THRESHOLD, KIND_LABELS, OTHER_GROUP, PAGE_SIZE, VENUE_TYPE_OF, countGroups, groupOf, groupsFor, type Group } from "./groups.ts";

export type Place = { id: string; name: string; address: string | null; website: string | null; kind_detail: string | null; format: string[]; suggested_by: string | null };
export const FORMAT_RU: Record<string, string> = { coffee: "кофе", breakfast: "завтраки", lunch: "обед", dinner: "ужин", aperitivo: "аперитив", dessert: "десерты" };
const TYPE_EMOJI: Record<string, string> = { cafe: "☕" };

export async function loadPlaces(q: Queryable, city: City, type: ActivityId): Promise<Place[]> {
  const vt = VENUE_TYPE_OF[type];
  if (!vt) return [];
  return (await q.query("SELECT id, name, address, website, kind_detail, format, suggested_by FROM venues WHERE city = $1 AND type = $2 ORDER BY lower(name)", [city, vt])).rows;
}

/** One place as a card. A missing address or website is simply not printed. */
export function placeCardHtml(p: Place, type: ActivityId, env: Env = {}): string {
  const g = groupOf(type, p.kind_detail, env);
  const kind = p.kind_detail ? KIND_LABELS[p.kind_detail] ?? null : null;
  const fmt = (p.format ?? []).map((f) => FORMAT_RU[f] ?? f).join(", ");
  const sub = [kind, fmt].filter(Boolean).join(" · ");
  return [`${g.key === OTHER_GROUP.key ? TYPE_EMOJI[type] ?? "📍" : g.emoji} <b>${esc(p.name)}</b>`, sub ? esc(sub) : "", p.address ? `📍 ${esc(p.address)}` : "", p.website ? esc(p.website) : "", p.suggested_by ? "👥 от участников" : ""].filter(Boolean).join("\n");
}

export type PlacesView = { messages: string[]; buttons: Button[][]; step: "groups" | "list"; more: boolean };
const MEETUPS_BUTTON: Button[] = [{ text: "🤝 Готовые встречи", callback_data: `f:g:${"meet"}` }];
// «Готовые встречи» are the app's meetups: they exist for Parma only
const meetups = (city: City): Button[][] => (city === "parma" ? [MEETUPS_BUTTON] : []);
const nav = (hasGroups: boolean, city: City): Button[][] => [
  ...meetups(city),
  ...(hasGroups ? [[{ text: "‹ К разделам", callback_data: "f:g:b" }]] : []),
  [{ text: "Другой тип", callback_data: "f:b:t" }, { text: "Другой город", callback_data: "f:b:c" }],
];

/** What the bot shows for «type» in «city». null: the city has no places of this type (the caller shows events/meetups as before). */
export async function placesView(q: Queryable, city: City, type: ActivityId, group: string | null, page: number, env: Env = {}): Promise<PlacesView | null> {
  const places = await loadPlaces(q, city, type);
  if (!places.length) return null;
  const title = `${TYPE_EMOJI[type] ?? "📍"} <b>${esc(activityLabelOf(type))} в ${CITY_PREPOSITIONAL[city]}</b>`;
  const counts = countGroups(type, places.map((p) => p.kind_detail), env);
  const grouped = groupsFor(type, env).length > 0 && places.length > GROUP_THRESHOLD;
  if (grouped && !group) {
    const rows: Button[][] = counts.map(({ group: g, count }) => [{ text: `${g.emoji} ${g.label} · ${count}`, callback_data: `f:g:${g.key}` }]);
    rows.push([{ text: `Все · ${places.length}`, callback_data: "f:g:all" }], ...meetups(city));
    rows.push([{ text: "Другой тип", callback_data: "f:b:t" }, { text: "Другой город", callback_data: "f:b:c" }]);
    return { messages: [`${title}\nМест: ${places.length}. Что ищем?`], buttons: rows, step: "groups", more: false };
  }
  const chosen = grouped && group && group !== "all" ? counts.find((c) => c.group.key === group)?.group ?? null : null;
  const shown = chosen ? places.filter((p) => groupOf(type, p.kind_detail, env).key === chosen.key) : places;
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const p = Math.min(Math.max(page, 0), pages - 1);
  const head = `${title}${chosen ? ` · ${chosen.emoji} ${esc(chosen.label)}` : ""}${pages > 1 ? ` (${p + 1}/${pages})` : ""}`;
  const cards = shown.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE).map((x) => placeCardHtml(x, type, env));
  const more = p < pages - 1;
  return { messages: [[head, ...cards.flatMap((c) => ["", c])].join("\n")], buttons: [...(more ? [[{ text: "Показать ещё", callback_data: "f:p" }]] : []), ...nav(grouped, city)], step: "list", more };
}
export const MEETUPS_KEY = "meet"; // not a group: the «Готовые встречи» answer of the type (the flow shows the old meetups cards)
export const isGroupKey = (type: ActivityId, key: string, env: Env = {}) => key === "all" || key === MEETUPS_KEY || key === "b" || key === OTHER_GROUP.key || groupsFor(type, env).some((g: Group) => g.key === key);
