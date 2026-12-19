// Polite HTTP: robots.txt, a clear User-Agent, at most 1 request per second per host, timeout, retry with backoff,
// and a content hash so unchanged pages can be skipped.
import { createHash } from "node:crypto";

export const USER_AGENT = "cispr-go-events-bot/0.1 (city events digest prototype; honours robots.txt)";
const PRODUCT = "cispr-go-events-bot";

export type FetchResult = { url: string; status: number; text: string; hash: string };
export type FetcherOptions = {
  fetchImpl?: typeof fetch;
  minIntervalMs?: number; // per host
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// ---- robots.txt ----------------------------------------------------------------
type Rule = { allow: boolean; pattern: RegExp; len: number };

function toRegex(path: string): RegExp {
  const end = path.endsWith("$");
  const body = (end ? path.slice(0, -1) : path).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp("^" + body + (end ? "$" : ""));
}

// Returns the rules that apply to us: the group naming our product token, else the "*" group.
export function parseRobots(txt: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if ((key === "allow" || key === "disallow") && val !== "") cur.rules.push({ allow: key === "allow", pattern: toRegex(val), len: val.length });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a && PRODUCT.includes(a) && a !== "*"));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

export function robotsAllows(rules: Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const r of rules) if (r.pattern.test(path) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = r;
  return best ? best.allow : true;
}

// ---- fetcher -------------------------------------------------------------------
export function createFetcher(opts: FetcherOptions = {}) {
  const f = opts.fetchImpl ?? fetch;
  const interval = opts.minIntervalMs ?? 1000;
  const timeout = opts.timeoutMs ?? 20_000;
  const retries = opts.retries ?? 2;
  const backoff = opts.backoffMs ?? 800;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const lastHit = new Map<string, number>();
  const robots = new Map<string, Rule[] | null>(); // null = could not be read
  let requests = 0;

  async function throttle(host: string) {
    const wait = (lastHit.get(host) ?? 0) + interval - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
  }

  async function get(url: string, accept = "text/html,application/xhtml+xml,application/json,text/calendar,application/rss+xml;q=0.9,*/*;q=0.5"): Promise<FetchResult> {
    const host = new URL(url).host;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      await throttle(host);
      requests++;
      try {
        const res = await f(url, { headers: { "user-agent": USER_AGENT, accept }, redirect: "follow", signal: AbortSignal.timeout(timeout) });
        const text = await res.text();
        if ((res.status >= 500 || res.status === 429) && attempt < retries) {
          const ra = Number(res.headers.get("retry-after"));
          await sleep(ra > 0 && ra < 30 ? ra * 1000 : backoff * 2 ** attempt);
          continue;
        }
        return { url, status: res.status, text, hash: sha256(text) };
      } catch (e) {
        lastErr = e;
        if (attempt < retries) await sleep(backoff * 2 ** attempt);
      }
    }
    throw new Error(`fetch failed for ${url}: ${(lastErr as Error)?.message ?? lastErr}`);
  }

  // true = allowed, false = disallowed, null = robots.txt unreadable (403 / 5xx / network): treated as "do not fetch".
  async function allowed(url: string): Promise<boolean | null> {
    const u = new URL(url);
    if (!robots.has(u.origin)) {
      try {
        const r = await get(`${u.origin}/robots.txt`, "text/plain");
        robots.set(u.origin, r.status === 404 ? [] : r.status >= 200 && r.status < 300 ? parseRobots(r.text) : null);
      } catch {
        robots.set(u.origin, null);
      }
    }
    const rules = robots.get(u.origin);
    return rules ? robotsAllows(rules, u.pathname + u.search) : null;
  }

  return { get, allowed, stats: () => ({ requests }) };
}
export type Fetcher = ReturnType<typeof createFetcher>;
