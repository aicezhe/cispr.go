// Shared types for the events pipeline. Plain TypeScript with no framework imports, so Node can run it directly.
export type City = "parma" | "milano" | "bologna";
export const CITIES: City[] = ["parma", "milano", "bologna"];

export type Category = "theater" | "music" | "cinema" | "exhibition" | "market" | "sport" | "club" | "family" | "other";
export const CATEGORIES: Category[] = ["theater", "music", "cinema", "exhibition", "market", "sport", "club", "family", "other"];

export type PriceType = "free" | "paid" | "unknown";
export type FetchMethod = "jsonld" | "ical" | "html" | "html_llm" | "rss" | "manual" | "llm_search";
export type SourceKind = "official_venue" | "city_portal" | "press" | "aggregator" | "manual";
export type SourceStatus = "candidate" | "active" | "disabled" | "rejected";

// What an adapter returns: loosely typed text straight from the source. Nothing here is trusted yet.
export type RawItem = {
  title: string;
  start: string | null; // ISO-like string; a date without a time means "time unknown"
  end?: string | null;
  allDay?: boolean;
  place?: string | null;
  address?: string | null;
  priceText?: string | null;
  url?: string | null;
  category?: string | null;
  description?: string | null;
  sourceUrl: string; // the page this item was read from
  timeInText?: boolean; // true when the start time was read from visible text (checked for LLM output)
};

// A validated event, ready for the database.
export type NormEvent = {
  city: City;
  title: string;
  startAt: Date;
  endAt: Date | null;
  allDay: boolean;
  placeName: string;
  address: string | null;
  category: Category;
  priceType: PriceType;
  priceFrom: number | null;
  priceTo: number | null;
  priceReduced?: number | null; // "ridotto": a separate reduced price; from = to = the full price
  priceWeekend?: number | null; // "в выходные": weekend/holiday price; from = to = the weekday price
  url: string | null;
  descriptionShort: string | null;
  sourceUrl: string;
};

export type SourceRow = {
  id: string;
  city: City;
  name: string;
  base_url: string | null;
  domain: string | null;
  kind: SourceKind;
  fetch_method: FetchMethod;
  fetch_config: Record<string, unknown>;
  trust_rank: number;
  status: SourceStatus;
  enabled: boolean;
  terms_checked_at: Date | null;
  robots_ok: boolean | null;
};

export type Window = { from: Date; to: Date };
export type Env = Record<string, string | undefined>;
