// Source registry (seed). Every source starts enabled=false with terms_checked_at NULL: a human confirms terms first.
// `status` records what recon found on 2026-12-19; see `notes` for the evidence per source.
import type { City, FetchMethod, SourceKind, SourceStatus } from "./types.ts";

export type SeedSource = {
  city: City;
  name: string;
  base_url: string | null;
  domain: string | null;
  kind: SourceKind;
  fetch_method: FetchMethod;
  fetch_config: Record<string, unknown>;
  trust_rank: number;
  status: SourceStatus;
  robots_ok: boolean | null;
  notes: string;
};

const RECON = "Recon 2026-12-19";

export const SEED_SOURCES: SeedSource[] = [
  // ---- Parma ----
  {
    city: "parma", name: "Teatro Regio di Parma", base_url: "https://www.teatroregioparma.it", domain: "teatroregioparma.it",
    kind: "official_venue", fetch_method: "html", trust_rank: 1, status: "candidate", robots_ok: true,
    fetch_config: { adapter: "regio-calendar", defaultPlace: "Teatro Regio di Parma", defaultAddress: "Strada Giuseppe Garibaldi 16/A, Parma" },
    notes: `${RECON}: robots.txt allows all. /calendario/?c_year=Y&c_month=M is static HTML; parser tested on a saved real page. Works.`,
  },
  {
    city: "parma", name: "Teatro Due", base_url: "https://www.teatrodue.org", domain: "teatrodue.org",
    kind: "official_venue", fetch_method: "jsonld", trust_rank: 1, status: "candidate", robots_ok: true,
    fetch_config: { adapter: "teatrodue-wp-jsonld", defaultPlace: "Teatro Due", defaultAddress: "Viale Basetti 12/A, Parma" },
    notes: `${RECON}: robots.txt allows all. Calendar page is JS-rendered, so we read the WordPress REST list of event pages and the Event JSON-LD on each. Works.`,
  },
  {
    city: "parma", name: "Complesso della Pilotta", base_url: null, domain: null,
    kind: "official_venue", fetch_method: "html", trust_rank: 1, status: "disabled", robots_ok: null,
    fetch_config: {},
    notes: `${RECON}: complessopilotta.it answers 403 to automated clients, including robots.txt, so permission cannot be verified. base_url left null. Ask the Pilotta for an iCal/RSS feed or permission.`,
  },
  {
    city: "parma", name: "Comune di Parma", base_url: null, domain: null,
    kind: "city_portal", fetch_method: "html", trust_rank: 1, status: "disabled", robots_ok: null,
    fetch_config: {},
    notes: `${RECON}: robots.txt is permissive, but comune.parma.it/it/vivere-parma/eventi has no event list in static HTML (JS-rendered) and agenda.comune.parma.it is a booking system, not events. No parser possible without a feed.`,
  },
  {
    city: "parma", name: "Parma Welcome", base_url: null, domain: null,
    kind: "city_portal", fetch_method: "html", trust_rank: 2, status: "disabled", robots_ok: null,
    fetch_config: {},
    notes: `${RECON}: parmawelcome.it answers 403 to automated clients, including robots.txt. Cannot be verified.`,
  },
  {
    city: "parma", name: "ParmaToday", base_url: "https://www.parmatoday.it", domain: "parmatoday.it",
    kind: "press", fetch_method: "jsonld", trust_rank: 3, status: "disabled", robots_ok: false,
    fetch_config: {},
    notes: `${RECON}: robots.txt explicitly forbids scraping, TDM and AI use without written permission from Citynews SpA. Never fetched. Needs a written licence.`,
  },
  {
    city: "parma", name: "Gazzetta di Parma — Gli appuntamenti di oggi", base_url: "https://www.gazzettadiparma.it", domain: "gazzettadiparma.it",
    kind: "press", fetch_method: "html_llm", trust_rank: 3, status: "candidate", robots_ok: true,
    fetch_config: { adapter: "gazzetta-daily", maxArticles: 8 },
    notes: `${RECON}: robots.txt does not block our user agent. Daily article is plain text ("alle 9,30 ..."), so it needs the Claude API (ANTHROPIC_API_KEY). Link discovery and text cleaning tested on saved pages; the LLM step is untested with a real key.`,
  },
  {
    city: "parma", name: "Oggi a Parma", base_url: "https://www.oggiaparma.it", domain: "oggiaparma.it",
    kind: "press", fetch_method: "html_llm", trust_rank: 4, status: "candidate", robots_ok: true,
    fetch_config: { adapter: "oggiaparma-posts", maxPosts: 25 },
    notes: `${RECON}: robots.txt blocks only /calendar/action~* and the ai1ec exporter. Its JSON-LD has no startDate (only datePublished = the 09:00 trap), so times come from page text via the LLM and are checked against the text. LLM step untested with a real key.`,
  },
  {
    city: "parma", name: "allevents.in Parma", base_url: "https://allevents.in/parma", domain: "allevents.in",
    kind: "aggregator", fetch_method: "html", trust_rank: 5, status: "disabled", robots_ok: false,
    fetch_config: { onlyCategories: ["club", "other"] },
    notes: `${RECON}: robots.txt says scraping and bulk collection are not permitted; an official API exists at developer.allevents.in. Never fetched.`,
  },
  // ---- Bologna ----
  {
    city: "bologna", name: "Bologna Welcome", base_url: "https://www.bolognawelcome.com", domain: "bolognawelcome.com",
    kind: "city_portal", fetch_method: "html", trust_rank: 2, status: "disabled", robots_ok: true,
    fetch_config: {},
    notes: `${RECON}: /en/events returns 200 but has no JSON-LD or feed in static HTML. No parser written yet.`,
  },
  // ---- Milano ----
  {
    city: "milano", name: "YesMilano", base_url: null, domain: null,
    kind: "city_portal", fetch_method: "html", trust_rank: 2, status: "disabled", robots_ok: null,
    fetch_config: {},
    notes: `${RECON}: yesmilano.it answers 403 to automated clients, including robots.txt. Cannot be verified.`,
  },
  {
    city: "milano", name: "Eventi at Milano", base_url: "https://www.eventiatmilano.it", domain: "eventiatmilano.it",
    kind: "press", fetch_method: "html_llm", trust_rank: 4, status: "disabled", robots_ok: true,
    fetch_config: {},
    notes: `${RECON}: robots.txt disallows the event-calendar query patterns; the home page has no event JSON-LD. No adapter yet.`,
  },
  {
    city: "milano", name: "Milano da Scrocco", base_url: null, domain: null,
    kind: "press", fetch_method: "html", trust_rank: 4, status: "disabled", robots_ok: null,
    fetch_config: {},
    notes: `${RECON}: robots.txt returns 404 and the site is JS-rendered, as noted in the brief. Disabled.`,
  },
];

// Long-running exhibitions entered by hand. The brief gives only the END date. The start is unknown, so we use
// a fixed documented "on view since" date; the digest shows these as "до {date}" and never as a clock time.
export const EXHIBITIONS_SINCE = "2026-12-19";
export type SeedExhibition = { title: string; place: string; address: string | null; until: string };
export const MANUAL_EXHIBITIONS: SeedExhibition[] = [
  { title: "LEI", place: "Palazzo del Governatore", address: null, until: "2027-03-08" },
  { title: "Gandini del Grano", place: "Complesso della Pilotta", address: null, until: "2027-01-17" },
  { title: "Caravaggio e la Luce del Seicento", place: "Palazzo Tarasconi", address: null, until: "2027-03-28" },
];
export const MANUAL_SOURCE_NAME = "Manual (admin)";
