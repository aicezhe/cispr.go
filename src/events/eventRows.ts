// The one SELECT list (and row mapper) behind the digest and the bot answers, so every card carries the same fields.
import type { DigestEvent } from "./format.ts";

export const EVENT_FROM = "events e LEFT JOIN venues v ON v.id = e.venue_id";
export const EVENT_COLS = `e.id, e.title, e.start_at, e.end_at, e.all_day, e.place_name, e.category, e.price_type, e.price_from, e.price_to, e.price_reduced, e.price_weekend, e.price_note, e.price_by, e.price_source_kind,
  e.url, e.description_short, e.permanent, e.venue_id, v.name AS venue_name, COALESCE(NULLIF(e.address_override, ''), v.address) AS venue_address, v.type AS venue_kind,
  (e.submitted_by_telegram_id IS NOT NULL) AS by_users`;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const rowToDigestEvent = (x: any): DigestEvent => ({
  id: x.id, title: x.title, startAt: new Date(x.start_at), endAt: x.end_at ? new Date(x.end_at) : null, allDay: x.all_day, placeName: x.place_name ?? "",
  category: x.category, priceType: x.price_type, priceFrom: num(x.price_from), priceTo: num(x.price_to), priceReduced: num(x.price_reduced), priceWeekend: num(x.price_weekend),
  priceNote: x.price_note ?? null, priceUnconfirmed: x.price_by === "llm" && (x.price_source_kind === "aggregator" || x.price_source_kind === "press"), url: x.url, description: x.description_short, permanent: x.permanent === true, venueId: x.venue_id ?? null,
  venueName: x.venue_name ?? null, venueAddress: x.venue_address ?? null, venueKind: x.venue_kind ?? null, byUsers: x.by_users,
});
