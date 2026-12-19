// The city's cinemas in the bot («Кино» -> [🎬 Кинотеатры]): venue cards with a map link, 5 per page.
// Callback data: f:g:cin (open the list)  f:g:b (back to the usual «Кино» answer)  f:p (next page, handled by the flow)
import type { Queryable } from "../events/db.ts";
import { CINEMA_KIND_LABEL } from "../events/cinemas.ts";
import { CITY_NOMINATIVE, esc } from "../events/format.ts";
import type { Button } from "../events/tg.ts";
import type { City } from "../events/types.ts";

export const CINEMAS_KEY = "cin";
export const CINEMA_PAGE_SIZE = 5;
export const CINEMAS_BUTTON: Button[] = [{ text: "🎬 Кинотеатры", callback_data: `f:g:${CINEMAS_KEY}` }];
export type Cinema = { id: string; name: string; address: string | null; website: string | null; kind_detail: string | null; suggested_by?: string | null };

export const loadCinemas = async (q: Queryable, city: City): Promise<Cinema[]> =>
  (await q.query("SELECT id, name, address, website, kind_detail, suggested_by FROM venues WHERE city = $1 AND type = 'cinema' ORDER BY lower(name)", [city])).rows;
export async function hasCinemas(q: Queryable, city: City): Promise<boolean> {
  return (await q.query("SELECT 1 FROM venues WHERE city = $1 AND type = 'cinema' LIMIT 1", [city])).rows.length > 0;
}

/** A search link built from the venue's own data; nothing is fetched. */
export const mapUrl = (c: { name: string; address: string | null }, city: City) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([c.name, c.address, CITY_NOMINATIVE[city]].filter(Boolean).join(", "))}`;

/** One cinema as a card. A missing address or website is not printed. */
export function cinemaCardHtml(c: Cinema, city: City): string {
  const kind = c.kind_detail ? CINEMA_KIND_LABEL[c.kind_detail] ?? null : null;
  const site = c.website && /^https:\/\//.test(c.website) ? `🔗 <a href="${esc(c.website).replace(/"/g, "&quot;")}">Сайт</a>` : "";
  return [`🎬 <b>${esc(c.name)}</b>`, kind ? esc(kind) : "", c.address ? `📍 ${esc(c.address)}` : "", site, `🗺 <a href="${esc(mapUrl(c, city)).replace(/"/g, "&quot;")}">Карта</a>`, c.suggested_by ? "👥 от участников" : ""].filter(Boolean).join("\n");
}

export type CinemasView = { messages: string[]; buttons: Button[][]; more: boolean };
export async function cinemasView(q: Queryable, city: City, page: number): Promise<CinemasView | null> {
  const list = await loadCinemas(q, city);
  if (!list.length) return null;
  const pages = Math.ceil(list.length / CINEMA_PAGE_SIZE);
  const p = Math.min(Math.max(page, 0), pages - 1);
  const head = `🎬 <b>Кинотеатры · ${esc(CITY_NOMINATIVE[city])}</b> (${list.length})${pages > 1 ? ` · ${p + 1}/${pages}` : ""}`;
  const cards = list.slice(p * CINEMA_PAGE_SIZE, (p + 1) * CINEMA_PAGE_SIZE).map((c) => cinemaCardHtml(c, city));
  const more = p < pages - 1;
  return {
    messages: [[head, ...cards.flatMap((c) => ["", c])].join("\n")],
    buttons: [...(more ? [[{ text: "Показать ещё", callback_data: "f:p" }]] : []), [{ text: "‹ К афише", callback_data: "f:g:b" }], [{ text: "Другой тип", callback_data: "f:b:t" }, { text: "Другой город", callback_data: "f:b:c" }]],
    more,
  };
}
