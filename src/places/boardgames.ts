// Board-game places in the bot («Настолки» -> [🎲 Где играть]): cards with address, website and a map link, 5 per page.
// Libraries and shops carry a tag: they are not places to play. Callback data: f:g:bg (open)  f:g:b (back to the usual answer)  f:p (next page, handled by the flow)
import type { Queryable } from "../events/db.ts";
import { BG_KIND_LABEL, BG_NOT_PLAY } from "../events/boardgames.ts";
import { CITY_NOMINATIVE, esc } from "../events/format.ts";
import type { Button } from "../events/tg.ts";
import type { City } from "../events/types.ts";

export const BG_KEY = "bg";
export const BG_PAGE_SIZE = 5;
export const BG_BUTTON: Button[] = [{ text: "🎲 Где играть", callback_data: `f:g:${BG_KEY}` }];
export const OUTSIDE_LABEL = "за городом";
export type BgPlace = { id: string; name: string; address: string | null; website: string | null; kind_detail: string | null; outside_city: boolean; suggested_by?: string | null };

export const loadBgPlaces = async (q: Queryable, city: City): Promise<BgPlace[]> =>
  (await q.query("SELECT id, name, address, website, kind_detail, outside_city, suggested_by FROM venues WHERE city = $1 AND type = 'boardgames' ORDER BY outside_city, COALESCE(kind_detail IN ('library', 'shop'), false), lower(name)", [city])).rows;
export async function hasBgPlaces(q: Queryable, city: City): Promise<boolean> {
  return (await q.query("SELECT 1 FROM venues WHERE city = $1 AND type = 'boardgames' LIMIT 1", [city])).rows.length > 0;
}

/** A plain maps search for "<name>, <city>" (https; nothing is fetched, no coordinates are stored). */
export const bgMapUrl = (name: string, city: City) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${CITY_NOMINATIVE[city]}`)}`;

/** One place as a card. A missing address or website is not printed; a library or a shop says it is not a place to play. */
export function bgCardHtml(p: BgPlace, city: City): string {
  const kind = p.kind_detail ? BG_KIND_LABEL[p.kind_detail] ?? null : null;
  const notPlay = !!p.kind_detail && BG_NOT_PLAY.includes(p.kind_detail);
  const tags = [kind, notPlay ? "не место для игры" : "", p.outside_city ? OUTSIDE_LABEL : ""].filter(Boolean).join(" · ");
  const site = p.website && /^https:\/\//.test(p.website) ? `🔗 <a href="${esc(p.website).replace(/"/g, "&quot;")}">Сайт</a>` : "";
  return [`🎲 <b>${esc(p.name)}</b>`, tags ? esc(tags) : "", p.address ? `📍 ${esc(p.address)}` : "", site, `🗺 <a href="${esc(bgMapUrl(p.name, city)).replace(/"/g, "&quot;")}">Карта</a>`, p.suggested_by ? "👥 от участников" : ""].filter(Boolean).join("\n");
}

export type BgView = { messages: string[]; buttons: Button[][]; more: boolean };
export async function bgView(q: Queryable, city: City, page: number): Promise<BgView | null> {
  const list = await loadBgPlaces(q, city);
  if (!list.length) return null;
  const pages = Math.ceil(list.length / BG_PAGE_SIZE);
  const p = Math.min(Math.max(page, 0), pages - 1);
  const head = `🎲 <b>Где играть · ${esc(CITY_NOMINATIVE[city])}</b> (${list.length})${pages > 1 ? ` · ${p + 1}/${pages}` : ""}`;
  const cards = list.slice(p * BG_PAGE_SIZE, (p + 1) * BG_PAGE_SIZE).map((x) => bgCardHtml(x, city));
  const more = p < pages - 1;
  return {
    messages: [[head, ...cards.flatMap((c) => ["", c])].join("\n")],
    buttons: [...(more ? [[{ text: "Показать ещё", callback_data: "f:p" }]] : []), [{ text: "‹ К встречам", callback_data: "f:g:b" }], [{ text: "Другой тип", callback_data: "f:b:t" }, { text: "Другой город", callback_data: "f:b:c" }]],
    more,
  };
}
