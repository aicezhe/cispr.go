// Source discovery. Every 10 days: refresh the known sources, and (only if LLM_SEARCH_ENABLED=true) ask Claude web search
// for events, then VERIFY each result in code (URL answers 200, page text contains the title and the date).
// An unknown domain with >= 2 verified events becomes a candidate and the admin is asked. Candidates never feed the digest.
import type { Env } from "./types.ts";
import type { Db } from "./db.ts";
import { getState, inTx, setState } from "./db.ts";
import { createFetcher, type Fetcher } from "./fetcher.ts";
import { dateEvidenced } from "./adapters/llm.ts";
import { htmlToText } from "./html.ts";
import { hostOf } from "./normalize.ts";
import { normalize_title } from "./text.ts";
import { sendAdmin } from "./tg.ts";
import { addDays, romeDate, startOfRomeDay, parseLooseIso } from "./time.ts";
import type { City } from "./types.ts";

export const DISCOVERY_EVERY_DAYS = 10;
// Never scraped, whatever a search returns.
const NEVER = [/(^|\.)facebook\.com$/, /(^|\.)instagram\.com$/, /(^|\.)google\.[a-z.]+$/, /(^|\.)eventbrite\.[a-z.]+$/, /(^|\.)fb\.com$/];
export const domainForbidden = (host: string) => NEVER.some((re) => re.test(host));

export type Found = { title: string; date: string; url: string };
export type Searcher = (o: { city: City; from: string; to: string }) => Promise<Found[]>;

export async function discoveryDue(db: Db, now: Date): Promise<boolean> {
  const last = await getState<{ at: string }>(db, "discovery:last_run");
  return !last || now.getTime() - new Date(last.at).getTime() >= DISCOVERY_EVERY_DAYS * 86_400_000 - 3600_000;
}

// Claude web search. UNTESTED against the live API (no key in the dev environment); the contract is covered with a mock.
export function createClaudeSearcher(env: Env = process.env, fetchImpl: typeof fetch = fetch): Searcher | null {
  if (env.LLM_SEARCH_ENABLED !== "true" || !env.ANTHROPIC_API_KEY) return null;
  const base = env.ANTHROPIC_API_BASE || "https://api.anthropic.com";
  return async ({ city, from, to }) => {
    const prompt = `Find public events in ${city} (Italy) between ${from} and ${to}. Prefer local venue, tourism and press sites; do not use Facebook, Instagram or Eventbrite. ` +
      `Answer with ONLY a JSON array of objects {"title": string, "date": "YYYY-MM-DD", "url": string}, url = the page of that event. At most 20 items.`;
    const res = await fetchImpl(`${base}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: env.EXTRACT_MODEL || "claude-haiku-5-5", max_tokens: 4096,
        tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }],
        messages: [{ role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`Claude API HTTP ${res.status}`);
    const body = (await res.json()) as { content?: { type: string; text?: string }[] };
    const text = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
    const m = text.match(/\[[\s\S]*\]/);
    if (!m) return [];
    try {
      const arr = JSON.parse(m[0]) as Found[];
      return arr.filter((x) => x && typeof x.title === "string" && typeof x.date === "string" && typeof x.url === "string");
    } catch {
      return [];
    }
  };
}

// Verified = robots allow it, URL returns 200, and the page text contains the title and the date.
export async function verifyFound(f: Found, fetcher: Fetcher): Promise<boolean> {
  const host = hostOf(f.url);
  if (!host || domainForbidden(host) || !/^https?:\/\//.test(f.url)) return false;
  const d = parseLooseIso(f.date);
  if (!d) return false;
  try {
    if ((await fetcher.allowed(f.url)) !== true) return false;
    const r = await fetcher.get(f.url);
    if (r.status !== 200) return false;
    const text = htmlToText(r.text);
    const nt = normalize_title(text);
    const title = normalize_title(f.title);
    return title.length >= 3 && nt.includes(title) && dateEvidenced(text, romeDate(d.date), []);
  } catch {
    return false;
  }
}

export type DiscoveryReport = { city: City; found: number; verified: number; candidates: { domain: string; id: string; samples: string[] }[] };

export async function runDiscovery(db: Db, o: { city: City; now?: Date; searcher?: Searcher | null; fetcher?: Fetcher; env?: Env; fetchImpl?: typeof fetch }): Promise<DiscoveryReport> {
  const now = o.now ?? new Date();
  const env = o.env ?? process.env;
  const fetcher = o.fetcher ?? createFetcher();
  const from = romeDate(startOfRomeDay(now));
  const to = romeDate(addDays(now, 30));
  const rep: DiscoveryReport = { city: o.city, found: 0, verified: 0, candidates: [] };

  const searcher = o.searcher === undefined ? createClaudeSearcher(env) : o.searcher;
  const verifiedByDomain = new Map<string, string[]>();
  if (searcher) {
    const found = await searcher({ city: o.city, from, to });
    rep.found = found.length;
    const known = new Set((await db.query("SELECT domain FROM event_sources WHERE domain IS NOT NULL")).rows.map((r) => r.domain as string));
    for (const f of found) {
      const host = hostOf(f.url);
      // Known domains (including rejected ones) are never fetched by discovery.
      if (!host || [...known].some((k) => host === k || host.endsWith("." + k))) continue;
      if (await verifyFound(f, fetcher)) {
        rep.verified++;
        verifiedByDomain.set(host, [...(verifiedByDomain.get(host) ?? []), f.url]);
      }
    }
    for (const [domain, urls] of verifiedByDomain) {
      if (urls.length < 2) continue;
      const samples = [...new Set(urls)].slice(0, 3);
      const id = await inTx(db, async (q) => {
        const r = await q.query(
          `INSERT INTO event_sources (city, name, base_url, domain, kind, fetch_method, fetch_config, trust_rank, status, enabled, added_by, notes)
           VALUES ($1,$2,$3,$4,'press','llm_search',$5::jsonb,5,'candidate',false,'discovery','Found by discovery; waiting for admin approval.')
           ON CONFLICT DO NOTHING RETURNING id`,
          [o.city, domain, `https://${domain}`, domain, JSON.stringify({ samples })],
        );
        return (r.rows[0]?.id as string | undefined) ?? null;
      });
      if (!id) continue; // already known: no duplicate candidate per domain
      rep.candidates.push({ domain, id, samples });
      await sendAdmin(
        `Новый источник (${o.city}): ${domain}\nПроверенных событий: ${urls.length}\n${samples.join("\n")}`,
        [[{ text: "Включить", callback_data: `src:approve:${id}` }, { text: "Отклонить", callback_data: `src:reject:${id}` }]],
        env, o.fetchImpl,
      );
    }
  }
  await db.query("INSERT INTO discovery_runs (city, window_start, window_end, found, verified, candidates_created) VALUES ($1,$2,$3,$4,$5,$6)", [o.city, from, to, rep.found, rep.verified, rep.candidates.length]);
  await setState(db, "discovery:last_run", { at: now.toISOString() });
  return rep;
}

// ---- approval flow (called from the bot) -----------------------------------------------------------
export async function approveSource(db: Db, id: string): Promise<{ name: string } | null> {
  // enabled + active, but terms_checked_at stays NULL: it is still never fetched until the admin confirms the terms.
  const r = await db.query("UPDATE event_sources SET status = 'active', enabled = true WHERE id = $1 AND status = 'candidate' RETURNING name", [id]);
  return r.rows[0] ? { name: r.rows[0].name } : null;
}
export async function confirmTerms(db: Db, id: string): Promise<boolean> {
  const r = await db.query("UPDATE event_sources SET terms_checked_at = now() WHERE id = $1 AND status = 'active' RETURNING id", [id]);
  return !!r.rows[0];
}
export async function rejectSource(db: Db, id: string): Promise<boolean> {
  const r = await db.query("UPDATE event_sources SET status = 'rejected', enabled = false WHERE id = $1 AND status IN ('candidate','active') RETURNING id", [id]);
  return !!r.rows[0];
}
