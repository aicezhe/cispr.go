// What an approved place suggestion becomes: a venue (museum / theatre / permanent_place), or, for exhibition kinds, the exhibition row itself.
import { SUGGEST_SPORT_TO_KIND } from "./sports.ts";
import type { Queryable } from "./db.ts";
import { SCHEMAS, isSuggestType, type SuggestType } from "../suggest/schemas.ts";

export const isExhibitionKind = (data: Record<string, unknown>) => {
  if (!isSuggestType(data.type)) return false;
  const s = SCHEMAS[data.type];
  return !!s.kindField && !!s.exhibitionKinds?.includes(String(data[s.kindField]));
};

// ---- approval: a place becomes a venue (the exhibition row itself is the card)
export async function materialize(q: Queryable, eventId: string): Promise<string | null> {
  const e = (await q.query("SELECT city, title, address, url, suggest_kind, suggest_data, submitted_by_telegram_id, venue_id FROM events WHERE id = $1", [eventId])).rows[0];
  if (!e || !e.suggest_kind || !isSuggestType(e.suggest_kind) || e.venue_id) return e?.venue_id ?? null;
  const d = e.suggest_data as Record<string, unknown>;
  if (isExhibitionKind({ ...d, type: e.suggest_kind })) return null;
  const s = SCHEMAS[e.suggest_kind as SuggestType];
  const venueType = (s.kindField && s.venueTypeByKind?.[String(d[s.kindField])]) || s.venueType || "permanent_place";
  const isCafe = venueType === "cafe"; // a café lands in its group by its kind
  await q.query(
    `INSERT INTO venues (city, name, type, address, website, suggested_by, kind_detail, format, source_note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (city, name) DO NOTHING`,
    [e.city, e.title, venueType, e.address, e.url, e.submitted_by_telegram_id, isCafe ? (d.kind as string) ?? null : null, isCafe && Array.isArray(d.format) ? d.format : [], isCafe ? "suggested via /suggest" : null],
  );
  if (venueType === "walk") {
    // the walk's own kinds -> the venue kinds of the walk list; where it starts is the «start» answer; walks are free
    const kind = ({ park: "park", embankment: "canal", center: "square", outskirts: "route" } as Record<string, string>)[String(d.kind)] ?? null;
    await q.query("UPDATE venues SET kind_detail = $3, start_point = $4, free = true WHERE city = $1 AND name = $2 AND type = 'walk' AND suggested_by IS NOT NULL", [e.city, e.title, kind, (d.start as string | undefined) ?? null]);
  }
  if (venueType === "sport") {
    // the suggestion's sports -> the venue kinds of the sports list
    await q.query("UPDATE venues SET kind_detail = $3 WHERE city = $1 AND name = $2 AND type = 'sport' AND suggested_by IS NOT NULL", [e.city, e.title, SUGGEST_SPORT_TO_KIND[String(d.sport)] ?? null]);
  }
  if (venueType === "boardgames") {
    // the suggestion's kinds -> the venue kinds of the board-game list
    const kind = ({ bar: "ludopub", club: "association", shop: "shop" } as Record<string, string>)[String(d.kind)] ?? null;
    await q.query("UPDATE venues SET kind_detail = $3 WHERE city = $1 AND name = $2 AND type = 'boardgames' AND suggested_by IS NOT NULL", [e.city, e.title, kind]);
  }
  const v = (await q.query("SELECT id FROM venues WHERE city = $1 AND name = $2", [e.city, e.title])).rows[0];
  if (v) await q.query("UPDATE events SET venue_id = $2 WHERE id = $1", [eventId, v.id]);
  return v?.id ?? null;
}
/** A hidden/rejected suggestion takes the venue it created with it. */
export async function dematerialize(q: Queryable, eventId: string): Promise<void> {
  const r = (await q.query("UPDATE events SET venue_id = NULL WHERE id = $1 AND suggest_kind IS NOT NULL RETURNING (SELECT venue_id FROM events WHERE id = $1) AS v", [eventId])).rows[0];
  if (r?.v) await q.query("DELETE FROM venues WHERE id = $1 AND suggested_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM events WHERE venue_id = $1)", [r.v]);
}

