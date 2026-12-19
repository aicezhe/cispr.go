// Which kind of page a price was read from. Config, not logic: edit the lists when a domain turns up.
//   official   the organiser's or the venue's own site, the ministry and the city
//   ticketing  a ticket seller
//   aggregator a listing site that copies other people's information
//   press      a newspaper or magazine
// When several pages carry a price the best kind wins: official > ticketing > aggregator > press.
export type PriceSourceKind = "official" | "ticketing" | "aggregator" | "press";
export const KIND_RANK: Record<PriceSourceKind, number> = { official: 0, ticketing: 1, aggregator: 2, press: 3 };
export const KINDS = Object.keys(KIND_RANK) as PriceSourceKind[];

export const PRICE_DOMAINS: Record<PriceSourceKind, string[]> = {
  official: [
    "cultura.gov.it", "beniculturali.it", "comune.parma.it", "regione.emilia-romagna.it", "turismo.comune.parma.it", "unipr.it",
    "complessopilotta.it", "palazzotarasconi.it", "museocineseparma.org", "museocineseparma.it", "museoglaucolombardi.it", "magnanirocca.it",
    "fondazionemagnanirocca.it", "csacparma.it", "museotoscanini.it", "lacasadellamusica.it", "apeparmamuseo.it", "castellodeiburattini.it",
  ],
  ticketing: ["ticketone.it", "vivaticket.com", "vivaticket.it", "ticketmaster.it", "mailticket.it", "musement.com", "getyourguide.com", "tiqets.com", "midaticket.it", "eventbrite.it", "eventbrite.com", "dice.fm", "liveticket.it", "boxol.it"],
  aggregator: ["cosedicasa.com", "arte.it", "artribune.com", "mentelocale.it", "museionline.info", "museionline.it", "parmatoday.it", "eventiesagre.it", "allevents.in", "parmaquotidiano.info", "emiliaromagnaturismo.it", "visitemilia.com", "mostre.it", "exibart.com"],
  press: ["finestresullarte.info", "gazzettadiparma.it", "ilsole24ore.com", "repubblica.it", "corriere.it", "ansa.it", "ilgiornale.it", "parmatoday.it", "lastampa.it", "quotidiano.net", "ilrestodelcarlino.it", "lagazzettadelmezzogiorno.it"],
};

export const hostOf = (url: string): string | null => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
};
const under = (host: string, domain: string) => host === domain || host.endsWith("." + domain);

export type KindHints = {
  ownUrl?: string | null;                         // the event's own link
  venueUrls?: (string | null | undefined)[];      // the venue's website / exhibitions page / tickets page
  sourceKind?: string | null;                     // event_sources.kind of the source that gave the link
};

/** The kind of a page. Order matters: a ticket seller or a newspaper is never "official", even when it is the event's own link. */
export function sourceKind(url: string, h: KindHints = {}): PriceSourceKind {
  const host = hostOf(url);
  if (!host) return "press";
  for (const k of ["ticketing", "aggregator", "press"] as const) if (PRICE_DOMAINS[k].some((d) => under(host, d))) return k;
  if (PRICE_DOMAINS.official.some((d) => under(host, d)) || /(^|\.)gov\.it$/.test(host)) return "official";
  if ((h.venueUrls ?? []).some((u) => u && hostOf(u) === host)) return "official";
  if (h.ownUrl && hostOf(h.ownUrl) === host) return "official";
  if (h.sourceKind === "official_venue" || h.sourceKind === "city_portal") return "official";
  if (h.sourceKind === "aggregator") return "aggregator";
  return "press";
}
