// `npm run prices`: the grounded price pipeline over everything upcoming or running in a city, with a plan that says what would be
// processed and why the rest is skipped. --dry never calls the model; --live does (budgeted). Same selection as `npm run describe`.
import type { Db } from "./db.ts";
import { createFetcher, type Fetcher } from "./fetcher.ts";
import { recordUsage, type SourceUsage } from "./describe.ts";
import { createPageCache } from "./pageCache.ts";
import {
  PRICE_PROMPT_VERSION, addPriceResult, emptyPriceReport, loadPriceCandidates, priceMaxCalls, priceNowLabel, recheckDays, repriceOne, type PriceCandidate, type PriceReport, type PricePage,
} from "./prices.ts";
import { sendAdmin } from "./tg.ts";
import { parseDay, romeDate, startOfRomeDay } from "./time.ts";
import type { City, Env } from "./types.ts";

export type PricePlanItem = { id: string; title: string; kind: "exhibition" | "event"; pages: PricePage[]; state: "candidate" | "skip"; reason?: string; candidate?: PriceCandidate };
export type PriceBackfillOptions = { model?: string; city: City; from?: string; limit?: number; dry?: boolean; live?: boolean; force?: boolean; ids?: string[]; env?: Env; fetcher?: Fetcher; f?: typeof fetch; now?: Date; notify?: boolean };
export type PriceItemResult = PricePlanItem & { result: string; parsed?: string; evidenceCount?: number; usedUrl?: string; usedKind?: string };
export type PriceBackfillReport = PriceReport & { mode: "dry" | "live"; city: City; from: string; limit: number; items: PriceItemResult[]; alreadyPriced: number };

export async function planPrices(db: Db, o: PriceBackfillOptions & { fetcher: Fetcher }): Promise<{ items: PricePlanItem[]; alreadyPriced: number }> {
  const now = o.now ?? new Date();
  const env = o.env ?? process.env;
  const fromAt = startOfRomeDay(parseDay(o.from ?? romeDate(now)));
  const only = o.ids?.length ? o.ids : null;
  const cands = await loadPriceCandidates(
    db,
    `e.city = $1 AND e.status IN ('ok', 'needs_review') AND (e.permanent OR v.type = 'permanent_place' OR COALESCE(e.end_at, e.start_at) >= $2) AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))`,
    [o.city, fromAt, only],
  );
  const meta = new Map<string, string>(
    (await db.query("SELECT id, category, submitted_by_telegram_id FROM events WHERE city = $1", [o.city])).rows.map((r: { id: string; category: string }) => [r.id, r.category]),
  );
  const items: PricePlanItem[] = [];
  let alreadyPriced = 0;
  const robots = new Map<string, boolean | null>();
  const recheckBefore = now.getTime() - recheckDays(env) * 86_400_000;
  for (const c of cands) {
    const has = c.now.type !== "unknown";
    const base: PricePlanItem = { id: c.id, title: c.title, kind: meta.get(c.id) === "exhibition" ? "exhibition" : "event", pages: c.pages, state: "skip" };
    if (has && (c.price_by === "manual" || c.price_by === "user" || c.price_by === "source")) { alreadyPriced++; continue; }
    if (!c.pages.length) { items.push({ ...base, reason: "no url" }); continue; }
    const forced = !!o.force && !!only;
    if (!forced && c.price_checked_at && c.price_checked_at.getTime() > recheckBefore) {
      items.push({ ...base, reason: `checked on ${romeDate(c.price_checked_at)}, next check after ${recheckDays(env)} days` });
      continue;
    }
    let allowed = false;
    let why = "robots.txt disallows the page";
    for (const p of c.pages) {
      const origin = new URL(p.url).origin;
      if (!robots.has(origin)) robots.set(origin, await o.fetcher.allowed(p.url));
      const ok = robots.get(origin);
      if (ok === true) { allowed = true; break; }
      why = ok === false ? "robots.txt disallows the page" : "robots.txt unreadable";
    }
    if (!allowed) { items.push({ ...base, reason: why }); continue; }
    items.push({ ...base, state: "candidate", candidate: c });
  }
  return { items, alreadyPriced };
}

export async function runPrices(db: Db, o: PriceBackfillOptions): Promise<PriceBackfillReport> {
  const env = o.model ? { ...(o.env ?? process.env), PRICE_MODEL: o.model } : (o.env ?? process.env); // --model beats the env for this run
  const now = o.now ?? new Date();
  const live = !!o.live && !o.dry;
  const limit = o.limit ?? priceMaxCalls(env);
  const fetcher = o.fetcher ?? createFetcher();
  const { items, alreadyPriced } = await planPrices(db, { ...o, fetcher, now });
  const rep: PriceBackfillReport = { ...emptyPriceReport(env), mode: live ? "live" : "dry", city: o.city, from: o.from ?? romeDate(now), limit, items: [], alreadyPriced };
  if (live && !env.ANTHROPIC_API_KEY) { rep.notes.push("ANTHROPIC_API_KEY is not set: nothing was sent (showing the dry plan)"); rep.mode = "dry"; }
  const reallyLive = rep.mode === "live";
  const pages = createPageCache(db, fetcher);
  const perSource: SourceUsage = new Map();
  let failures = 0;
  for (const it of items) {
    if (it.state === "skip") { rep.items.push({ ...it, result: it.reason! }); continue; }
    if (rep.calls >= limit) { rep.capped = true; rep.items.push({ ...it, result: `not processed: call limit ${limit} reached` }); continue; }
    if (!reallyLive) { rep.items.push({ ...it, result: "would process (no call made)" }); rep.calls++; continue; }
    if (failures >= 3) { rep.items.push({ ...it, result: "not processed: 3 API errors in a row" }); continue; }
    const c = it.candidate!;
    const r = await repriceOne(db, c, { env, fetcher, f: o.f, now, force: !!o.force && !!o.ids?.length, pages, callsLeft: () => limit - rep.calls });
    const change = addPriceResult(rep, perSource, c, r);
    if (change && o.notify) await sendAdmin(change, undefined, env, o.f).catch(() => {});
    const last = r.calls[r.calls.length - 1];
    const url = r.url ?? last?.url;
    const kind = r.kind ?? last?.kind;
    if (r.status === "error") failures++; else failures = 0;
    rep.items.push({
      ...it, usedUrl: url, usedKind: kind,
      result: r.status === "written" ? "written" : r.status === "skipped" ? `skipped: ${r.reason}` : r.status === "error" ? `error: ${r.reason}` : r.status === "none" ? `no price: ${r.reason}` : `rejected: ${r.reason}`,
      parsed: r.price ? `${priceNowLabel({ type: r.price.type, from: r.price.from, to: r.price.to, reduced: r.price.reduced, weekend: r.price.weekend })}${r.price.note ? ` (${r.price.note})` : ""}` : undefined,
      evidenceCount: r.price?.evidence.length,
    });
  }
  if (reallyLive) await recordUsage(db, perSource);
  rep.costUsd = Math.round(rep.costUsd * 100_000) / 100_000;
  return rep;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/** Plain-text report for the terminal. */
export function formatPrices(r: PriceBackfillReport): string {
  const out: string[] = [];
  out.push(`${r.mode === "live" ? "LIVE" : "DRY RUN (no model calls)"} · ${r.city} · from ${r.from} · limit ${r.limit} calls · model ${r.model} · prompt ${PRICE_PROMPT_VERSION}`);
  for (const n of r.notes) out.push(`note: ${n}`);
  out.push("");
  for (const i of r.items) {
    const best = i.usedUrl ? { url: i.usedUrl, kind: i.usedKind } : i.pages[0];
    out.push(`- [${i.kind}] ${clip(i.title, 70)}  <${i.id.slice(0, 8)}>`);
    out.push(`    source: ${best ? `${best.url} (${best.kind})` : "—"}${!i.usedUrl && i.pages.length > 1 ? `  +${i.pages.length - 1} more page(s)` : ""}`);
    out.push(`    result: ${i.result}`);
    if (i.parsed) out.push(`    price: ${i.parsed}  (evidence quotes: ${i.evidenceCount ?? 0})`);
  }
  const count = (f: (i: PriceItemResult) => boolean) => r.items.filter(f).length;
  out.push("");
  out.push(`items listed: ${r.items.length} (already priced by hand or by a source parser, not listed: ${r.alreadyPriced})`);
  out.push(`  ${r.mode === "live" ? "processed" : "would process"}: ${count((i) => i.state === "candidate" && !/^not processed/.test(i.result))}; no usable url: ${count((i) => i.result === "no url")}; robots: ${count((i) => /^robots/.test(i.result))}; recently checked: ${count((i) => /^checked on/.test(i.result))}`);
  out.push(`model ${r.model} · calls: ${r.mode === "live" ? r.calls : `0 (would make up to ${r.calls})`}${r.capped ? " (limit reached)" : ""} · written ${r.written} · rejected ${r.rejected} · no price ${r.none} · tokens in/out: ${r.inputTokens}/${r.outputTokens} · estimated cost: $${r.costUsd.toFixed(4)} (an estimate)`);
  for (const c of r.changes) out.push(c);
  return out.join("\n");
}

/** The step at the end of `npm run events:seed`: runs only with ANTHROPIC_API_KEY and without --no-prices. Returns null when skipped. */
export async function seedPriceStep(db: Db, o: { city: City; env?: Env; noPrices?: boolean; fetcher?: Fetcher; f?: typeof fetch; now?: Date; limit?: number }): Promise<PriceBackfillReport | null> {
  const env = o.env ?? process.env;
  if (o.noPrices || !env.ANTHROPIC_API_KEY) return null;
  return runPrices(db, { city: o.city, live: true, env, fetcher: o.fetcher, f: o.f, now: o.now, limit: o.limit, notify: true });
}
