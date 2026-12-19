// `npm run describe`: the grounded description pipeline over everything upcoming or running in a city, with a plan that says
// what would be processed and why the rest is skipped. --dry never calls the model; --live does (budgeted).
import type { Db } from "./db.ts";
import { createFetcher, type Fetcher } from "./fetcher.ts";
import {
  PAGE_URL, PROMPT_VERSION, RECHECK_AFTER_DAYS, describeOne, descriptionModel, findEventId, maxCallsPerRun, recordUsage, type Candidate, type SourceUsage,
} from "./describe.ts";
import { romeDate, startOfRomeDay, parseDay } from "./time.ts";
import type { City, Env } from "./types.ts";

export type PlanState = "candidate" | "skip";
export type PlanItem = {
  id: string; title: string; kind: "exhibition" | "event"; url: string | null; urlKind: "event url" | "venue exhibitions page" | null;
  state: PlanState; reason?: string; candidate?: Candidate;
};
export type BackfillOptions = { model?: string; city: City; from?: string; limit?: number; dry?: boolean; live?: boolean; force?: boolean; ids?: string[]; env?: Env; fetcher?: Fetcher; f?: typeof fetch; now?: Date };
export type ItemResult = PlanItem & { result: string; description?: string; evidenceCount?: number; input?: number; output?: number };
export type BackfillReport = {
  mode: "dry" | "live"; city: City; from: string; limit: number; model: string; promptVersion: string; items: ItemResult[]; alreadyDescribed: number;
  calls: number; inputTokens: number; outputTokens: number; costUsd: number; written: number; rejected: number; capped: boolean; notes: string[];
};

/** Everything upcoming/running that still needs a description, or is protected by a hand-written one, with the verdict for each. */
export async function planBackfill(db: Db, o: BackfillOptions): Promise<{ items: PlanItem[]; alreadyDescribed: number }> {
  const now = o.now ?? new Date();
  const from = o.from ?? romeDate(now);
  const fromAt = startOfRomeDay(parseDay(from));
  const only = o.ids?.length ? o.ids : null;
  const rows = (
    await db.query(
      `SELECT e.id, e.title, e.category, e.url AS own_url, ${PAGE_URL} AS url, e.city, e.primary_source_id, e.description_short, e.description_by, e.description_source_hash,
              e.description_generated_at, e.submitted_by_telegram_id
       FROM events e LEFT JOIN venues v ON v.id = e.venue_id
       WHERE e.city = $1 AND e.status IN ('ok', 'needs_review')
         AND (e.permanent OR v.type = 'permanent_place' OR COALESCE(e.end_at, e.start_at) >= $2)
         AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))
       ORDER BY e.start_at, e.title`,
      [o.city, fromAt, only],
    )
  ).rows;
  const items: PlanItem[] = [];
  let alreadyDescribed = 0;
  const recheckBefore = now.getTime() - RECHECK_AFTER_DAYS * 86_400_000;
  const robots = new Map<string, boolean | null>();
  const fetcher = o.fetcher ?? createFetcher();
  for (const r of rows) {
    const hasText = !!r.description_short?.trim();
    const manual = r.description_by === "manual" || r.description_by === "user";
    const base: PlanItem = {
      id: r.id, title: r.title, kind: r.category === "exhibition" ? "exhibition" : "event", url: r.url ?? null,
      urlKind: r.url ? (r.own_url?.trim() ? "event url" : "venue exhibitions page") : null, state: "skip",
    };
    if (hasText && !manual) { alreadyDescribed++; continue; } // nothing to do and nothing to explain
    if (manual && hasText) { items.push({ ...base, reason: `${r.description_by} description present: not touched` }); continue; }
    if (r.submitted_by_telegram_id !== null) { items.push({ ...base, reason: "submitted by a user: the typed link is never fetched" }); continue; }
    if (!r.url || !/^https?:\/\//i.test(r.url)) { items.push({ ...base, url: null, urlKind: null, reason: "no url" }); continue; }
    const forced = !!o.force && !!only;
    if (!forced && r.description_generated_at && new Date(r.description_generated_at).getTime() > recheckBefore) {
      items.push({ ...base, reason: `tried on ${romeDate(new Date(r.description_generated_at))}, next attempt after ${RECHECK_AFTER_DAYS} days or when the page changes` });
      continue;
    }
    const origin = new URL(r.url).origin;
    if (!robots.has(origin)) robots.set(origin, await fetcher.allowed(r.url));
    const ok = robots.get(origin);
    if (ok !== true) { items.push({ ...base, reason: ok === false ? "robots.txt disallows the page" : "robots.txt unreadable" }); continue; }
    items.push({
      ...base, state: "candidate",
      candidate: { id: r.id, title: r.title, url: r.url, city: r.city, primary_source_id: r.primary_source_id, description_short: r.description_short, description_by: r.description_by, description_source_hash: r.description_source_hash },
    });
  }
  return { items, alreadyDescribed };
}

export async function runBackfill(db: Db, o: BackfillOptions): Promise<BackfillReport> {
  const env = o.model ? { ...(o.env ?? process.env), DESCRIPTION_MODEL: o.model } : (o.env ?? process.env); // --model beats the env for this run
  const now = o.now ?? new Date();
  const live = !!o.live && !o.dry;
  const limit = o.limit ?? maxCallsPerRun(env);
  const fetcher = o.fetcher ?? createFetcher();
  const { items, alreadyDescribed } = await planBackfill(db, { ...o, fetcher, now });
  const rep: BackfillReport = {
    mode: live ? "live" : "dry", city: o.city, from: o.from ?? romeDate(now), limit, model: descriptionModel(env), promptVersion: PROMPT_VERSION, items: [], alreadyDescribed,
    calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, written: 0, rejected: 0, capped: false, notes: [],
  };
  if (live && !env.ANTHROPIC_API_KEY) {
    rep.notes.push("ANTHROPIC_API_KEY is not set: nothing was sent (showing the dry plan)");
    rep.mode = "dry";
  }
  const reallyLive = rep.mode === "live";
  const perSource: SourceUsage = new Map();
  let failures = 0;
  for (const it of items) {
    if (it.state === "skip") { rep.items.push({ ...it, result: it.reason! }); continue; }
    if (rep.calls >= limit) { rep.capped = true; rep.items.push({ ...it, result: `not processed: call limit ${limit} reached` }); continue; }
    if (!reallyLive) { rep.calls++; rep.items.push({ ...it, result: "would process (no call made)" }); continue; }
    if (failures >= 3) { rep.items.push({ ...it, result: "not processed: 3 API errors in a row" }); continue; }
    const r = await describeOne(db, it.candidate!, { env, fetcher, f: o.f, now, force: !!o.force && !!o.ids?.length });
    if (r.status === "skipped") { rep.items.push({ ...it, result: r.reason ?? "skipped" }); continue; } // no call was made
    rep.calls++;
    if (r.call) {
      rep.inputTokens += r.call.input; rep.outputTokens += r.call.output; rep.costUsd += r.call.costUsd;
      const src = it.candidate!.primary_source_id;
      if (src) { const s = perSource.get(src) ?? { calls: 0, input: 0, output: 0, cost: 0 }; perSource.set(src, { calls: s.calls + 1, input: s.input + r.call.input, output: s.output + r.call.output, cost: s.cost + r.call.costUsd }); }
    }
    if (r.status === "written") { rep.written++; failures = 0; rep.items.push({ ...it, result: "written", description: r.summary, evidenceCount: r.evidenceCount, input: r.call?.input, output: r.call?.output }); }
    else if (r.status === "rejected") { rep.rejected++; failures = 0; rep.items.push({ ...it, result: `rejected: ${r.reason}`, input: r.call?.input, output: r.call?.output }); }
    else { failures++; rep.items.push({ ...it, result: `error: ${r.reason}` }); }
  }
  if (reallyLive) await recordUsage(db, perSource);
  rep.costUsd = Math.round(rep.costUsd * 100_000) / 100_000;
  return rep;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/** Plain-text report for the terminal. */
export function formatBackfill(r: BackfillReport): string {
  const out: string[] = [];
  out.push(`${r.mode === "live" ? "LIVE" : "DRY RUN (no model calls)"} · ${r.city} · from ${r.from} · limit ${r.limit} calls · model ${r.model} · prompt ${r.promptVersion}`);
  for (const n of r.notes) out.push(`note: ${n}`);
  out.push("");
  for (const i of r.items) {
    out.push(`- [${i.kind}] ${clip(i.title, 70)}  <${i.id.slice(0, 8)}>`);
    out.push(`    url: ${i.url ?? "—"}${i.urlKind ? ` (${i.urlKind})` : ""}`);
    out.push(`    result: ${i.result}`);
    if (i.description) out.push(`    description: ${i.description}  (evidence: ${i.evidenceCount ?? 0})`);
  }
  const count = (f: (i: ItemResult) => boolean) => r.items.filter(f).length;
  out.push("");
  out.push(`items listed: ${r.items.length} (already described, not listed: ${r.alreadyDescribed})`);
  out.push(`  ${r.mode === "live" ? "processed" : "would process"}: ${count((i) => i.state === "candidate" && !/^not processed/.test(i.result))}; no url: ${count((i) => i.result === "no url")}; robots: ${count((i) => /^robots/.test(i.result))}; manual/user description: ${count((i) => /description present/.test(i.result))}; recently tried: ${count((i) => /^tried on/.test(i.result))}`);
  out.push(`model ${r.model} · calls: ${r.mode === "live" ? r.calls : `0 (would make ${r.calls})`}${r.capped ? " (limit reached)" : ""} · written ${r.written} · rejected ${r.rejected} · tokens in/out: ${r.inputTokens}/${r.outputTokens} · estimated cost: $${r.costUsd.toFixed(4)} (an estimate)`);
  return out.join("\n");
}

export { findEventId };

/** The step at the end of `npm run events:seed`: runs only with ANTHROPIC_API_KEY and without --no-describe. Returns null when skipped. */
export async function seedDescribeStep(db: Db, o: { city: City; env?: Env; noDescribe?: boolean; fetcher?: Fetcher; f?: typeof fetch; now?: Date; limit?: number }): Promise<BackfillReport | null> {
  const env = o.env ?? process.env;
  if (o.noDescribe || !env.ANTHROPIC_API_KEY) return null;
  return runBackfill(db, { city: o.city, live: true, env, fetcher: o.fetcher, f: o.f, now: o.now, limit: o.limit });
}
