// Weekly cross-check: exhibitions an aggregator lists that no venue page / seed row knows about become admin CANDIDATES.
// Nothing is ever inserted into `events` from here. Aggregators are fetched only when robots.txt allows it AND a human
// confirmed their terms (same gate as every other source).
import type { Db } from "./db.ts";
import { getState, setState } from "./db.ts";
import { createFetcher, sha256, type Fetcher } from "./fetcher.ts";
import { validateExhibition } from "./exhibitions.ts";
import { htmlToText } from "./html.ts";
import type { Llm } from "./adapters/llm.ts";
import { normalize_title, similarity } from "./text.ts";
import { sendAdmin } from "./tg.ts";
import { romeDate } from "./time.ts";
import type { City, Env, SourceRow } from "./types.ts";

export function crosscheckGate(s: SourceRow): string | null {
  if (s.fetch_config?.crosscheck !== true) return "not a cross-check source";
  if (s.status !== "active") return `status is ${s.status}`;
  if (!s.enabled) return "enabled=false";
  if (!s.terms_checked_at) return "terms_checked_at is not set";
  if (s.robots_ok === false) return "robots_ok=false";
  if (!s.base_url || !s.fetch_config.url) return "no verified url";
  return null;
}

export type CrosscheckReport = { source: string; status: "ok" | "skipped" | "failed"; skipped?: string; found: number; known: number; candidates: string[]; error?: string };

export async function runCrosscheck(db: Db, o: { city: City; now?: Date; llm: Llm | null; fetcher?: Fetcher; env?: Env; fetchImpl?: typeof fetch }): Promise<CrosscheckReport[]> {
  const now = o.now ?? new Date();
  const fetcher = o.fetcher ?? createFetcher();
  const out: CrosscheckReport[] = [];
  const sources = (await db.query("SELECT * FROM event_sources WHERE city = $1 AND kind = 'aggregator' ORDER BY name", [o.city])).rows as SourceRow[];
  for (const s of sources) {
    const rep: CrosscheckReport = { source: s.name, status: "ok", found: 0, known: 0, candidates: [] };
    const gate = crosscheckGate(s);
    if (gate) {
      if (s.fetch_config?.crosscheck === true) out.push({ ...rep, status: "skipped", skipped: gate });
      continue;
    }
    try {
      const url = String(s.fetch_config.url);
      if ((await fetcher.allowed(url)) !== true) {
        out.push({ ...rep, status: "skipped", skipped: "robots.txt does not allow it (or is unreadable)" });
        continue;
      }
      if (!o.llm?.extractExhibitions) {
        out.push({ ...rep, status: "skipped", skipped: "needs the Claude API (ANTHROPIC_API_KEY)" });
        continue;
      }
      const page = await fetcher.get(url);
      if (page.status !== 200) throw new Error(`HTTP ${page.status}`);
      const text = htmlToText(page.text);
      const got = await o.llm.extractExhibitions({ text, pageUrl: url, venue: `any venue in ${o.city}`, today: romeDate(now) });
      const valid = got.filter((g) => g.hostedHere && validateExhibition(g, { domain: s.domain ?? "", pageText: text, now }).ok);
      rep.found = valid.length;
      const known = (await db.query("SELECT title FROM events WHERE city = $1 AND category = 'exhibition' AND COALESCE(end_at, start_at) >= now() - interval '60 days'", [o.city])).rows as { title: string }[];
      for (const g of valid) {
        if (known.some((k) => similarity(k.title, g.title) >= 0.8)) {
          rep.known++;
          continue;
        }
        const key = `xcheck:${sha256(`${normalize_title(g.title)}|${g.start}`)}`;
        if (await getState(db, key)) continue; // already told the admin
        await setState(db, key, { title: g.title, at: now.toISOString() });
        rep.candidates.push(g.title);
        await sendAdmin(`🔎 Новая выставка? (${s.name})\n${g.title}\n🗓 ${g.start} – ${g.end}${g.place ? `\n📍 ${g.place}` : ""}\n${g.url ?? url}\nНа площадке не найдена; автоматически не публикуется. Добавить: /addevent`, undefined, o.env, o.fetchImpl);
      }
    } catch (e) {
      rep.status = "failed";
      rep.error = (e as Error).message;
    }
    out.push(rep);
  }
  return out;
}
