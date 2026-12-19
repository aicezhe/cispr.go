import type { Adapter } from "./types.ts";
import { gazzettaAdapter } from "./gazzetta.ts";
import { icalAdapter } from "./ical.ts";
import { oggiAParmaAdapter } from "./oggiaparma.ts";
import { regioAdapter } from "./regio.ts";
import { rssAdapter } from "./rss.ts";
import { teatroDueAdapter } from "./teatrodue.ts";
import { venueExhibitionsAdapter } from "./venueExhibitions.ts";

// The `adapter` key in event_sources.fetch_config picks the parser. Sources of kind "manual" have none.
export const ADAPTERS: Record<string, Adapter> = {
  "regio-calendar": regioAdapter,
  "teatrodue-wp-jsonld": teatroDueAdapter,
  "gazzetta-daily": gazzettaAdapter,
  "oggiaparma-posts": oggiAParmaAdapter,
  ical: icalAdapter,
  rss: rssAdapter,
  "venue-exhibitions": venueExhibitionsAdapter,
};
