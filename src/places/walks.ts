// Walking places in the bot («Прогулка» -> [🌳 Места для прогулок]): cards with the start point, «бесплатно» and a map link.
// More than GROUP_THRESHOLD places in the city: a group screen first (groups.ts). 5 cards per page.
// Callback data: f:g:walk (open)  f:g:w:<group|all> (group chosen)  f:g:wb (back to the groups)  f:g:b (back to the usual answer)  f:p (next page, handled by the flow)
import type { Queryable } from "../events/db.ts";
import { CITY_NOMINATIVE, esc } from "../events/format.ts";
import type { Button } from "../events/tg.ts";
import type { City, Env } from "../events/types.ts";
import { ALWAYS_GROUP_KINDS, GROUP_THRESHOLD, KIND_LABELS, OTHER_GROUP, PAGE_SIZE, countGroups, groupOf, groupsFor } from "./groups.ts";

export const WALKS_KEY = "walk"; // st.group while the list is open; "w:<group>" once a group is chosen
export const WALKS_BUTTON: Button[] = [{ text: "🌳 Места для прогулок", callback_data: `f:g:${WALKS_KEY}` }];
export type Walk = { id: string; name: string; kind_detail: string | null; start_point: string | null; free?: boolean | null; suggested_by?: string | null };

export const loadWalks = async (q: Queryable, city: City): Promise<Walk[]> =>
  (await q.query("SELECT id, name, kind_detail, start_point, free, suggested_by FROM venues WHERE city = $1 AND type = 'walk' ORDER BY lower(name)", [city])).rows;
export async function hasWalks(q: Queryable, city: City): Promise<boolean> {
  return (await q.query("SELECT 1 FROM venues WHERE city = $1 AND type = 'walk' LIMIT 1", [city])).rows.length > 0;
}

/** A plain maps search for "<name>, <city>" (https; no coordinates are stored and nothing is fetched). */
export const walkMapUrl = (name: string, city: City) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${CITY_NOMINATIVE[city]}`)}`;

/** One walking place as a card. A missing start point is not printed; «бесплатно» only when free is true (a church: unknown, nothing is said). */
export function walkCardHtml(w: Walk, city: City, env: Env = {}): string {
  const g = groupOf("walk", w.kind_detail, env);
  const kind = w.kind_detail ? KIND_LABELS[w.kind_detail] ?? null : null;
  return [
    `${g.key === OTHER_GROUP.key ? "🌳" : g.emoji} <b>${esc(w.name)}</b>`,
    kind ? esc(kind) : "",
    w.start_point ? `${w.kind_detail === "church" ? "📍" : "Старт:"} ${esc(w.start_point)}` : "", // a church's start point is its address
    w.free === true ? "бесплатно" : "",
    `🗺 <a href="${esc(walkMapUrl(w.name, city)).replace(/"/g, "&quot;")}">Карта</a>`,
    w.suggested_by ? "👥 от участников" : "",
  ].filter(Boolean).join("\n");
}

export type WalksView = { messages: string[]; buttons: Button[][]; step: "groups" | "list"; more: boolean };
const NAV: Button[] = [{ text: "Другой тип", callback_data: "f:b:t" }, { text: "Другой город", callback_data: "f:b:c" }];

/** `state` is the flow's group value: "walk" (just opened) or "w:<group key | all>". */
export async function walksView(q: Queryable, city: City, state: string, page: number, env: Env = {}): Promise<WalksView | null> {
  const walks = await loadWalks(q, city);
  if (!walks.length) return null;
  const title = `🌳 <b>Места для прогулок · ${esc(CITY_NOMINATIVE[city])}</b>`;
  const counts = countGroups("walk", walks.map((w) => w.kind_detail), env);
  const always = ALWAYS_GROUP_KINDS.walk ?? [];
  const grouped = groupsFor("walk", env).length > 0 && (walks.length > GROUP_THRESHOLD || walks.some((w) => !!w.kind_detail && always.includes(w.kind_detail)));
  const chosenKey = state.startsWith("w:") ? state.slice(2) : null;
  if (grouped && !chosenKey) {
    const rows: Button[][] = counts.map(({ group: g, count }) => [{ text: `${g.emoji} ${g.label} · ${count}`, callback_data: `f:g:w:${g.key}` }]);
    rows.push([{ text: `Все · ${walks.length}`, callback_data: "f:g:w:all" }], [{ text: "‹ К афише", callback_data: "f:g:b" }], NAV);
    return { messages: [`${title}\nМест: ${walks.length}. Что ищем?`], buttons: rows, step: "groups", more: false };
  }
  const chosen = grouped && chosenKey && chosenKey !== "all" ? counts.find((c) => c.group.key === chosenKey)?.group ?? null : null;
  const shown = chosen ? walks.filter((w) => groupOf("walk", w.kind_detail, env).key === chosen.key) : walks;
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const p = Math.min(Math.max(page, 0), pages - 1);
  const head = `${title}${chosen ? ` · ${chosen.emoji} ${esc(chosen.label)}` : ""}${pages > 1 ? ` (${p + 1}/${pages})` : ""}`;
  const cards = shown.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE).map((w) => walkCardHtml(w, city, env));
  const more = p < pages - 1;
  return {
    messages: [[head, ...cards.flatMap((c) => ["", c])].join("\n")],
    buttons: [...(more ? [[{ text: "Показать ещё", callback_data: "f:p" }]] : []), [grouped ? { text: "‹ К разделам", callback_data: "f:g:wb" } : { text: "‹ К афише", callback_data: "f:g:b" }], NAV],
    step: "list", more,
  };
}
export const isWalkState = (g: string | null | undefined): g is string => g === WALKS_KEY || !!g?.startsWith("w:");
