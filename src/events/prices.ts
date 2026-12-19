// Grounded ticket prices. The model reads ONE page and must quote it; nothing it says is stored until code has checked that
//  - every quote is a verbatim piece of the page text, and every number it reports (and every number in its note) is in a quote;
//  - every price field is covered by a quote, the numbers are sane (0 < price <= 1000, reduced <= full, weekend >= full),
//    and "free" never goes together with a price.
// A failed check keeps the old price and is logged. Prices typed by a person (price_by = 'manual') or read by a source parser
// (price_by = 'source') are never touched. Between several pages the best kind wins: official > ticketing > aggregator > press.
import type { Db } from "./db.ts";
import { createFetcher, type Fetcher } from "./fetcher.ts";
import { estimateCostUsd, recordUsage, PAGE_URL, type SourceUsage, type Usage } from "./describe.ts";
import { createPageCache, type PageCache } from "./pageCache.ts";
import { priceLabel } from "./format.ts";
import { KIND_RANK, sourceKind, type PriceSourceKind } from "./priceSources.ts";
import { PRICE_PROMPT_VERSION, SYSTEM, TOOL, buildMessages } from "./prompts/price.ts";
import { sendAdmin } from "./tg.ts";
import { modelParams } from "./llmParams.ts";
import { normalize_title } from "./text.ts";
import type { City, Env } from "./types.ts";

export { PRICE_PROMPT_VERSION };
export const DEFAULT_PRICE_MODEL = "claude-sonnet-5-5";
export const DEFAULT_PRICE_MAX_CALLS = 30;
export const DEFAULT_RECHECK_DAYS = 14;
export const MAX_PRICE = 1000;
export const MAX_PAGES_PER_EVENT = 3;

export const priceModel = (env: Env) => env.PRICE_MODEL?.trim() || DEFAULT_PRICE_MODEL;
export const priceMaxCalls = (env: Env) => {
  const n = Number(env.PRICE_MAX_CALLS_PER_RUN);
  return env.PRICE_MAX_CALLS_PER_RUN !== undefined && env.PRICE_MAX_CALLS_PER_RUN !== "" && Number.isInteger(n) && n >= 0 ? n : DEFAULT_PRICE_MAX_CALLS;
};
export const recheckDays = (env: Env) => {
  const n = Number(env.PRICE_RECHECK_DAYS);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_RECHECK_DAYS;
};

// ---- verification (pure, tested)
const fold = (s: string) => s.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[“”«»]/g, '"').replace(/\s+/g, " ").trim();
const numbersIn = (s: string): Set<number> => new Set((s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => Number(x.replace(",", "."))));
const FREE_WORDS = /\b(?:liber[oaie]|gratuit[oaie]|gratis|free|entrata\s+libera)\b/i;

export type ValidPrice = { type: "free" | "paid"; from: number | null; to: number | null; reduced: number | null; weekend: number | null; note: string | null; evidence: string[] };
export type PriceCheck = { kind: "price"; price: ValidPrice } | { kind: "none" } | { kind: "reject"; reason: string };

export function validatePrice(out: unknown, pageText: string): PriceCheck {
  const o = (out ?? null) as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return { kind: "reject", reason: "no JSON object" };
  const numOrNull = (k: string): number | null | "bad" => {
    const v = o[k];
    if (v === null || v === undefined) return null;
    return typeof v === "number" && Number.isFinite(v) ? v : "bad";
  };
  const full = numOrNull("full"), reduced = numOrNull("reduced"), weekend = numOrNull("weekend"), fromP = numOrNull("from_price");
  if ([full, reduced, weekend, fromP].includes("bad")) return { kind: "reject", reason: "a price is not a number" };
  const free = o.free === true ? true : o.free === false || o.free === null || o.free === undefined ? false : "bad";
  if (free === "bad") return { kind: "reject", reason: "free is not a boolean" };
  const f = full as number | null, r = reduced as number | null, w = weekend as number | null, fp = fromP as number | null;
  const anyPrice = f !== null || r !== null || w !== null || fp !== null;
  if (!free && !anyPrice) return { kind: "none" }; // "unclear": all nulls

  if (free && anyPrice) return { kind: "reject", reason: "free=true together with a price" };
  for (const [n, v] of [["full", f], ["reduced", r], ["weekend", w], ["from_price", fp]] as const) {
    if (v !== null && !(v > 0 && v <= MAX_PRICE)) return { kind: "reject", reason: `${n} ${v} is outside 0..${MAX_PRICE}` };
  }
  if (f !== null && fp !== null) return { kind: "reject", reason: "full and from_price together" };
  if ((r !== null || w !== null) && f === null) return { kind: "reject", reason: "reduced/weekend without a full price" };
  if (r !== null && f !== null && r > f) return { kind: "reject", reason: `reduced ${r} is above full ${f}` };
  if (w !== null && f !== null && w < f) return { kind: "reject", reason: `weekend ${w} is below full ${f}` };

  const evidence = Array.isArray(o.evidence) ? o.evidence.filter((e): e is string => typeof e === "string").map((e) => e.replace(/\s+/g, " ").trim()).filter(Boolean) : [];
  if (evidence.length < 1 || evidence.length > 5) return { kind: "reject", reason: "evidence must have 1 to 5 quotes" };
  const page = fold(pageText);
  for (const q of evidence) if (q.length > 300 || !page.includes(fold(q))) return { kind: "reject", reason: `evidence is not a verbatim quote of the page: "${q.slice(0, 60)}"` };
  const inEvidence = numbersIn(evidence.join(" \n "));
  for (const [n, v] of [["full", f], ["reduced", r], ["weekend", w], ["from_price", fp]] as const) {
    if (v !== null && !inEvidence.has(v)) return { kind: "reject", reason: `${n} ${v} is not in any evidence quote` };
  }
  if (free && !evidence.some((q) => FREE_WORDS.test(q))) return { kind: "reject", reason: "free=true but no quote says the entry is free" };

  let note: string | null = typeof o.note === "string" ? o.note.replace(/\s+/g, " ").trim() : null;
  if (note) {
    if (note.length > 80) return { kind: "reject", reason: `note is ${note.length} characters (max 80)` };
    if (/[<>]|https?:\/\//i.test(note)) return { kind: "reject", reason: "note contains markup or a link" };
    for (const n of numbersIn(note)) if (!inEvidence.has(n)) return { kind: "reject", reason: `the number ${n} in the note is not in any evidence quote` };
  }
  if (!note) note = null;
  return free
    ? { kind: "price", price: { type: "free", from: null, to: null, reduced: null, weekend: null, note, evidence } }
    : { kind: "price", price: { type: "paid", from: f ?? fp, to: f !== null ? f : null, reduced: r, weekend: w, note, evidence } };
}

// ---- the model call
export async function callPriceModel(env: Env, title: string, text: string, f: typeof fetch = fetch): Promise<{ output: unknown; usage: Usage; model: string }> {
  const model = priceModel(env);
  const base = env.ANTHROPIC_API_BASE || "https://api.anthropic.com";
  const res = await f(`${base}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: 400, ...modelParams(model, TOOL.name), system: SYSTEM, tools: [TOOL], messages: buildMessages(title, text) }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Claude API HTTP ${res.status}: ${(await res.text().catch(() => "")).replace(/sk-[\w-]+/g, "sk-…").replace(/\s+/g, " ").slice(0, 300)}`);
  const body = (await res.json()) as { content?: { type: string; input?: unknown }[]; usage?: { input_tokens?: number; output_tokens?: number } };
  return { output: body.content?.find((c) => c.type === "tool_use")?.input ?? null, usage: { input: body.usage?.input_tokens ?? 0, output: body.usage?.output_tokens ?? 0 }, model };
}

// ---- candidates
export type PriceNow = { type: string; from: number | null; to: number | null; reduced: number | null; weekend: number | null };
export type PricePage = { url: string; kind: PriceSourceKind };
export type PriceCandidate = {
  id: string; title: string; city: City; primary_source_id: string | null; price_by: string | null; price_source_kind: PriceSourceKind | null; price_source_url: string | null;
  price_source_hash: string | null; price_checked_at: Date | null; now: PriceNow; pages: PricePage[];
};
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Candidate rows for the given extra WHERE (always: not user-submitted, price not typed by a person / read by a source parser). */
export async function loadPriceCandidates(db: Db, where: string, params: unknown[], allowUser = false): Promise<PriceCandidate[]> {
  const rows = (
    await db.query(
      `SELECT e.id, e.title, e.city, e.primary_source_id, e.category, e.url AS own_url, ${PAGE_URL} AS page_url, v.website, v.exhibitions_url, v.tickets_url,
              e.price_type, e.price_from, e.price_to, e.price_reduced, e.price_weekend, e.price_by, e.price_source_kind, e.price_source_url, e.price_source_hash, e.price_checked_at, e.submitted_by_telegram_id,
              COALESCE((SELECT json_agg(json_build_object('url', l.source_url, 'kind', s.kind)) FROM event_source_links l JOIN event_sources s ON s.id = l.source_id
                        WHERE l.event_id = e.id AND l.source_url ~* '^https?://' AND s.kind <> 'manual'), '[]'::json) AS links
       FROM events e LEFT JOIN venues v ON v.id = e.venue_id
       WHERE ${where} AND (e.submitted_by_telegram_id IS NULL OR $${params.length + 1}::boolean) -- a link typed in by a user is fetched only when the admin asks for that one card
       ORDER BY e.start_at, e.title`,
      [...params, allowUser],
    )
  ).rows;
  return rows.map((r) => {
    const hints = { ownUrl: r.own_url, venueUrls: [r.website, r.exhibitions_url, r.tickets_url] };
    const seen = new Set<string>();
    const pages: PricePage[] = [];
    const add = (url: string | null | undefined, srcKind?: string | null) => {
      if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
      seen.add(url);
      pages.push({ url, kind: sourceKind(url, { ...hints, sourceKind: srcKind ?? null }) });
    };
    add(r.own_url);
    if (r.category === "exhibition") add(r.exhibitions_url);
    for (const l of r.links as { url: string; kind: string }[]) add(l.url, l.kind);
    pages.sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]); // stable: official first, then own url before the rest
    return {
      id: r.id, title: r.title, city: r.city, primary_source_id: r.primary_source_id, price_by: r.price_by, price_source_kind: r.price_source_kind, price_source_url: r.price_source_url,
      price_source_hash: r.price_source_hash, price_checked_at: r.price_checked_at ? new Date(r.price_checked_at) : null,
      now: { type: r.price_type, from: n(r.price_from), to: n(r.price_to), reduced: n(r.price_reduced), weekend: n(r.price_weekend) }, pages,
    };
  });
}

// ---- one event
export type PriceCall = { id: string; title: string; url: string; kind: PriceSourceKind; model: string; input: number; output: number; costUsd: number; result: "written" | "rejected" | "none" | "error"; reason?: string };
export type PriceOne = {
  status: "written" | "rejected" | "none" | "skipped" | "error"; reason?: string; calls: PriceCall[]; price?: ValidPrice; url?: string; kind?: PriceSourceKind; hash?: string;
  changed?: { old: PriceNow; next: PriceNow };
};
export type PriceCtx = { env: Env; fetcher: Fetcher; f?: typeof fetch; now: Date; force?: boolean; pages: PageCache; callsLeft: () => number };

const hasPrice = (c: PriceCandidate) => c.now.type !== "unknown";
const same = (a: PriceNow, b: PriceNow) => a.type === b.type && a.from === b.from && a.to === b.to && a.reduced === b.reduced && a.weekend === b.weekend;
export const priceNowLabel = (p: PriceNow) => (p.type === "unknown" ? "нет цены" : priceLabel({ priceType: p.type as "free" | "paid", priceFrom: p.from, priceTo: p.to, priceReduced: p.reduced, priceWeekend: p.weekend }));

async function touch(db: Db, id: string, now: Date) {
  await db.query("UPDATE events SET price_checked_at = $2, price_prompt_version = $3 WHERE id = $1 AND (price_by IS NULL OR price_by = 'llm')", [id, now, PRICE_PROMPT_VERSION]);
}

export async function repriceOne(db: Db, c: PriceCandidate, ctx: PriceCtx): Promise<PriceOne> {
  if (c.price_by === "manual" || c.price_by === "user") return { status: "skipped", reason: "price was typed by a person: left as it is", calls: [] };
  if (c.price_by === "source" && hasPrice(c)) return { status: "skipped", reason: "price comes from a source parser: not overwritten", calls: [] };
  const own = hasPrice(c) && c.price_by === "llm";
  const oldRank = own ? KIND_RANK[c.price_source_kind ?? "press"] : 99;
  const calls: PriceCall[] = [];
  let last = "no page to read";
  let tried = 0;
  for (const p of c.pages) {
    if (tried >= MAX_PAGES_PER_EVENT) break;
    const rank = KIND_RANK[p.kind];
    if (own && rank > oldRank) { last = `${p.kind} page ranks below the current ${c.price_source_kind} source`; continue; }
    if (own && rank === oldRank && p.url !== c.price_source_url) { last = "another page of the same kind: the current source stays"; continue; }
    const pg = await ctx.pages.get(p.url);
    if (!pg.ok) { last = pg.reason; continue; }
    if (!normalize_title(pg.text).includes(normalize_title(c.title))) { last = "the title is not on the page (wrong page?)"; continue; }
    if (own && rank === oldRank && !ctx.force && pg.hash === c.price_source_hash) { await touch(db, c.id, ctx.now); return { status: "skipped", reason: "page unchanged since the price was read", calls }; }
    if (ctx.callsLeft() <= 0) return { status: "skipped", reason: "call limit reached", calls };
    tried++;
    let res: Awaited<ReturnType<typeof callPriceModel>>;
    try {
      res = await callPriceModel(ctx.env, c.title, pg.text, ctx.f);
    } catch (e) {
      const call: PriceCall = { id: c.id, title: c.title, url: p.url, kind: p.kind, model: priceModel(ctx.env), input: 0, output: 0, costUsd: 0, result: "error", reason: (e as Error).message };
      return { status: "error", reason: (e as Error).message, calls: [...calls, call] };
    }
    const costUsd = estimateCostUsd(ctx.env, res.usage.input, res.usage.output, res.model);
    const log = (result: PriceCall["result"], reason?: string): PriceCall => ({ id: c.id, title: c.title, url: p.url, kind: p.kind, model: res.model, input: res.usage.input, output: res.usage.output, costUsd, result, reason });
    const v = validatePrice(res.output, pg.text);
    if (v.kind !== "price") {
      calls.push(log(v.kind === "none" ? "none" : "rejected", v.kind === "reject" ? v.reason : "the page gives no clear price for this event"));
      last = v.kind === "reject" ? v.reason : "the page gives no clear price for this event";
      if (v.kind === "reject") console.error(`[price] ${c.id} rejected (${p.url}): ${v.reason}`);
      continue;
    }
    const pr = v.price;
    const next: PriceNow = { type: pr.type, from: pr.from, to: pr.to, reduced: pr.reduced, weekend: pr.weekend };
    const w = await db.query(
      `UPDATE events SET price_type = $2, price_from = $3, price_to = $4, price_reduced = $5, price_weekend = $6, price_note = $7, price_by = 'llm', price_evidence = $8::jsonb,
         price_source_url = $9, price_source_hash = $10, price_source_kind = $11, price_checked_at = $12, price_prompt_version = $13, updated_at = now()
       WHERE id = $1 AND (price_by IS NULL OR price_by = 'llm') AND (price_type = 'unknown' OR price_by = 'llm')`,
      [c.id, pr.type, pr.from, pr.to, pr.reduced, pr.weekend, pr.note, JSON.stringify(pr.evidence), p.url, pg.hash, p.kind, ctx.now, PRICE_PROMPT_VERSION],
    );
    if (!w.rowCount) { calls.push(log("rejected", "not written: the price was set by someone else meanwhile")); return { status: "skipped", reason: "price was set by someone else meanwhile", calls }; }
    calls.push(log("written"));
    return { status: "written", price: pr, url: p.url, kind: p.kind, hash: pg.hash, calls, changed: own && !same(c.now, next) ? { old: c.now, next } : undefined };
  }
  if (calls.length) { await touch(db, c.id, ctx.now); return { status: calls.some((x) => x.result === "rejected") ? "rejected" : "none", reason: last, calls }; }
  return { status: "skipped", reason: last, calls };
}

// ---- the pass after an ingest
export type PriceReport = {
  model: string; promptVersion: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number; written: number; rejected: number; none: number; skipped: number; errors: number;
  capped: boolean; changes: string[]; details: PriceCall[]; notes: string[];
};
export type PricePassOptions = { env?: Env; fetcher?: Fetcher; f?: typeof fetch; now?: Date; city?: City; maxCalls?: number; pages?: PageCache; notify?: boolean };

export const emptyPriceReport = (env: Env): PriceReport => ({ model: priceModel(env), promptVersion: PRICE_PROMPT_VERSION, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, written: 0, rejected: 0, none: 0, skipped: 0, errors: 0, capped: false, changes: [], details: [], notes: [] });

/** Folds one event's result into the report and the per-source usage; returns the change line, if any. */
export function addPriceResult(rep: PriceReport, perSource: SourceUsage, c: PriceCandidate, r: PriceOne): string | null {
  for (const call of r.calls) {
    rep.calls++; rep.details.push(call); rep.inputTokens += call.input; rep.outputTokens += call.output; rep.costUsd += call.costUsd;
    if (c.primary_source_id) {
      const s = perSource.get(c.primary_source_id) ?? { calls: 0, input: 0, output: 0, cost: 0 };
      perSource.set(c.primary_source_id, { calls: s.calls + 1, input: s.input + call.input, output: s.output + call.output, cost: s.cost + call.costUsd });
    }
  }
  if (r.status === "written") rep.written++;
  else if (r.status === "rejected") rep.rejected++;
  else if (r.status === "none") rep.none++;
  else if (r.status === "error") rep.errors++;
  else rep.skipped++;
  if (r.status === "written" && r.changed) {
    const line = `цена изменилась: ${c.title} ${priceNowLabel(r.changed.old)} -> ${priceNowLabel(r.changed.next)}`;
    rep.changes.push(line);
    return line;
  }
  return null;
}

export async function pricePass(db: Db, o: PricePassOptions = {}): Promise<PriceReport | null> {
  const env = o.env ?? process.env;
  if (!env.ANTHROPIC_API_KEY) return null; // no key: the step is skipped silently
  const now = o.now ?? new Date();
  const max = o.maxCalls ?? priceMaxCalls(env);
  const fetcher = o.fetcher ?? createFetcher();
  const pages = o.pages ?? createPageCache(db, fetcher);
  const rep = emptyPriceReport(env);
  const cands = await loadPriceCandidates(
    db,
    `e.status IN ('ok', 'needs_review') AND (e.price_type = 'unknown' OR e.price_by = 'llm') AND (e.price_by IS NULL OR e.price_by = 'llm')
     AND (e.permanent OR v.type = 'permanent_place' OR COALESCE(e.end_at, e.start_at) >= $1)
     AND (e.price_checked_at IS NULL OR e.price_checked_at < $1::timestamptz - make_interval(days => $3))
     AND ($2::text IS NULL OR e.city = $2)`,
    [now, o.city ?? null, recheckDays(env)],
  );
  const perSource: SourceUsage = new Map();
  let failures = 0;
  for (const c of cands.slice(0, 300)) {
    if (!c.pages.length) continue;
    if (rep.calls >= max) { rep.capped = true; break; }
    const r = await repriceOne(db, c, { env, fetcher, f: o.f, now, pages, callsLeft: () => max - rep.calls });
    const change = addPriceResult(rep, perSource, c, r);
    if (change && o.notify !== false) await sendAdmin(change, undefined, env, o.f).catch(() => {});
    if (r.status === "error") { if (++failures >= 3) { rep.notes.push("stopped after 3 API errors in a row"); break; } } else failures = 0;
  }
  await recordUsage(db, perSource);
  rep.costUsd = Math.round(rep.costUsd * 100_000) / 100_000;
  return rep;
}

// ---- admin helpers
export async function priceInfo(db: Db, id: string) {
  const r = await db.query(
    `SELECT title, price_type, price_from, price_to, price_reduced, price_weekend, price_note, price_by, price_evidence, price_source_url, price_source_kind, price_source_hash, price_checked_at, price_prompt_version FROM events WHERE id = $1`,
    [id],
  );
  return r.rows[0] ?? null;
}

/** Re-read one event now, ignoring the 14-day wait and the unchanged-page rule. Never touches manual/source prices. */
export async function reprice(db: Db, id: string, ctx: { env: Env; fetcher?: Fetcher; f?: typeof fetch; now?: Date; pages?: PageCache }): Promise<PriceOne> {
  const c = (await loadPriceCandidates(db, "e.id = $1", [id], true))[0];
  if (!c) return { status: "skipped", reason: "событие не найдено ", calls: [] };
  if (!ctx.env.ANTHROPIC_API_KEY) return { status: "skipped", reason: "ANTHROPIC_API_KEY не задан", calls: [] };
  const fetcher = ctx.fetcher ?? createFetcher();
  const rep = emptyPriceReport(ctx.env);
  const r = await repriceOne(db, c, { env: ctx.env, fetcher, f: ctx.f, now: ctx.now ?? new Date(), force: true, pages: ctx.pages ?? createPageCache(db, fetcher), callsLeft: () => 1_000 });
  const perSource: SourceUsage = new Map();
  const change = addPriceResult(rep, perSource, c, r);
  await recordUsage(db, perSource);
  if (change) await sendAdmin(change, undefined, ctx.env, ctx.f).catch(() => {});
  return r;
}
