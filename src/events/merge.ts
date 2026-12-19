// Pure decision logic for "is this the same event?" and "whose value wins?". No database in here, so it is easy to test.
import { MERGE_AT, REVIEW_AT, fingerprint, samePlace, similarity } from "./text.ts";
import { romeDate } from "./time.ts";
import type { NormEvent } from "./types.ts";

export type Existing = NormEvent & { id: string; fingerprint: string; status: "ok" | "needs_review" | "rejected" | "cancelled"; primaryRank: number; primarySourceId?: string | null; venueId?: string | null; descriptionBy?: string | null; priceBy?: string | null };

export type Match =
  | { kind: "exact"; target: Existing }
  | { kind: "merge"; target: Existing; sim: number }
  | { kind: "review"; target: Existing; sim: number }
  | { kind: "new" };

// candidates: events of the same city (the caller narrows by date; we re-check here).
export function matchEvent(incoming: NormEvent, candidates: Existing[]): Match {
  const fp = fingerprint(incoming.title, incoming.placeName, incoming.startAt);
  const exact = candidates.find((c) => c.fingerprint === fp);
  if (exact) return { kind: "exact", target: exact };

  const day = romeDate(incoming.startAt);
  let best: { c: Existing; sim: number } | null = null;
  for (const c of candidates) {
    if (c.status === "rejected" || c.status === "cancelled") continue;
    if (romeDate(c.startAt) !== day || !samePlace(c.placeName, incoming.placeName)) continue;
    const sim = similarity(c.title, incoming.title);
    if (!best || sim > best.sim) best = { c, sim };
  }
  if (best && best.sim >= MERGE_AT) return { kind: "merge", target: best.c, sim: best.sim };
  if (best && best.sim >= REVIEW_AT) return { kind: "review", target: best.c, sim: best.sim };
  return { kind: "new" };
}

export type Patch = Partial<Pick<NormEvent, "title" | "startAt" | "endAt" | "allDay" | "placeName" | "address" | "category" | "priceType" | "priceFrom" | "priceTo" | "priceReduced" | "priceWeekend" | "url" | "descriptionShort">>;

// Field-level priority. A lower trust_rank number wins, field by field:
//  - an incoming value replaces an existing one only if the incoming source ranks strictly better (smaller number);
//  - an incoming value fills a field that is empty, whatever the rank;
//  - an empty incoming value never overwrites anything.
// Equal ranks: the first writer stays. "Official dates always win" follows because official sources have rank 1
// and press has rank 3+: their start/end replace press dates even when press already had a value.
export function mergeFields(existing: Existing, incoming: NormEvent, incomingRank: number): { patch: Patch; takesPrimary: boolean } {
  const better = incomingRank < existing.primaryRank;
  const patch: Patch = {};

  const set = <K extends keyof Patch>(k: K, value: Patch[K], isEmpty: boolean, incomingEmpty: boolean) => {
    if (incomingEmpty) return;
    if (isEmpty || better) if (JSON.stringify(existing[k as keyof Existing]) !== JSON.stringify(value)) patch[k] = value;
  };
  const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

  // date and time as one group: a source that knows the time fills a "time unknown" (all-day) event.
  const incomingHasTime = !incoming.allDay;
  if (!same(existing.startAt, incoming.startAt) || existing.allDay !== incoming.allDay) {
    if ((existing.allDay && incomingHasTime) || better) {
      patch.startAt = incoming.startAt;
      patch.allDay = incoming.allDay;
    }
  }
  if (!same(existing.endAt, incoming.endAt)) {
    if ((existing.endAt === null && incoming.endAt) || (better && incoming.endAt)) patch.endAt = incoming.endAt;
  }
  set("title", incoming.title, false, !incoming.title);
  set("placeName", incoming.placeName, false, !incoming.placeName);
  set("address", incoming.address, !existing.address, !incoming.address);
  set("category", incoming.category, existing.category === "other", incoming.category === "other");
  if (incoming.priceType !== "unknown" && (existing.priceType === "unknown" || better)) {
    if (existing.priceType !== incoming.priceType || existing.priceFrom !== incoming.priceFrom || existing.priceTo !== incoming.priceTo || (existing.priceReduced ?? null) !== (incoming.priceReduced ?? null) || (existing.priceWeekend ?? null) !== (incoming.priceWeekend ?? null)) {
      patch.priceType = incoming.priceType;
      patch.priceFrom = incoming.priceFrom;
      patch.priceTo = incoming.priceTo;
      patch.priceReduced = incoming.priceReduced ?? null;
      patch.priceWeekend = incoming.priceWeekend ?? null;
    }
  }
  set("url", incoming.url, !existing.url, !incoming.url);
  set("descriptionShort", incoming.descriptionShort, !existing.descriptionShort, !incoming.descriptionShort);
  return { patch, takesPrimary: better };
}

// A press item "market, 1-20 Dec" next to the tourism portal's list of the actual days: keep the precise one.
// Returns ids of multi-day events from a WORSE source that are covered by better-ranked events with the same place and a similar title.
export type RangeProbe = { id: string; title: string; placeName: string; startAt: Date; endAt: Date | null; rank: number };
export function supersededRanges(events: RangeProbe[]): string[] {
  const out: string[] = [];
  for (const r of events) {
    if (!r.endAt || romeDate(r.endAt) === romeDate(r.startAt)) continue;
    const covered = events.some(
      (e) =>
        e.id !== r.id &&
        e.rank < r.rank &&
        e.startAt >= r.startAt &&
        e.startAt <= r.endAt! &&
        samePlace(e.placeName, r.placeName) &&
        similarity(e.title, r.title) >= MERGE_AT,
    );
    if (covered) out.push(r.id);
  }
  return out;
}

// An exhibition lasts for months, so it cannot be matched by date: same exhibition = similar title + same place
// (rejected rows included, so a hidden exhibition is never re-created). An unknown place matches only an unknown place.
export function matchExhibition(incoming: NormEvent, candidates: Existing[]): { kind: "exact" | "merge" | "new"; target?: Existing } {
  const fp = fingerprint(incoming.title, incoming.placeName, incoming.startAt);
  const exact = candidates.find((c) => c.fingerprint === fp);
  if (exact) return { kind: "exact", target: exact };
  let best: { c: Existing; sim: number } | null = null;
  for (const c of candidates) {
    if (c.category !== "exhibition") continue;
    const placeOk = !incoming.placeName || !c.placeName ? incoming.placeName === c.placeName : samePlace(c.placeName, incoming.placeName);
    if (!placeOk) continue;
    const sim = similarity(c.title, incoming.title);
    if (!best || sim > best.sim) best = { c, sim };
  }
  return best && best.sim >= MERGE_AT ? { kind: "merge", target: best.c } : { kind: "new" };
}
