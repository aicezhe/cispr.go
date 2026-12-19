// Short Russian descriptions for events and exhibitions that have none, written by Claude from the event's own detail page,
// and VERIFIED IN CODE before anything is stored. The model is never trusted:
//  - evidence quotes must appear verbatim in the source text; digits in the summary must appear there too;
//  - the first sentence must name the genre/format the source states (text wins over the category field);
//  - a genre the source does not state (e.g. guessed from the title) is rejected; so is an unsupported "instrumental"/"vocal"/... remark.
// A failed check leaves the description empty. There is one model (DESCRIPTION_MODEL) and no automatic escalation to a bigger one.
import { inTx, type Db, type Queryable } from "./db.ts";
import { createFetcher, sha256, type Fetcher } from "./fetcher.ts";
import { CLARIFICATIONS, genresInRussian, genresInSource } from "./genreMap.ts";
import { decodeEntities, htmlToText } from "./html.ts";
import { PROMPT_VERSION, SYSTEM, TOOL, buildMessages } from "./prompts/description.ts";
import { normalize_title } from "./text.ts";
import type { City, Env } from "./types.ts";

export const DEFAULT_DESCRIPTION_MODEL = "claude-haiku-5-5";
export const DEFAULT_MAX_CALLS = 30;
export const MAX_SUMMARY = 200;
export const MAX_SOURCE_TEXT = 6000;
export const RECHECK_AFTER_DAYS = 7;
export { PROMPT_VERSION };

export const descriptionModel = (env: Env) => env.DESCRIPTION_MODEL?.trim() || DEFAULT_DESCRIPTION_MODEL;
export const maxCallsPerRun = (env: Env) => {
  const n = Number(env.DESCRIPTION_MAX_CALLS_PER_RUN);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MAX_CALLS;
};
// Estimated price, USD per million tokens. An ESTIMATE: override with DESCRIPTION_PRICE_IN / DESCRIPTION_PRICE_OUT when the price list changes.
export function estimateCostUsd(env: Env, inputTokens: number, outputTokens: number): number {
  const pin = Number(env.DESCRIPTION_PRICE_IN) || 1;
  const pout = Number(env.DESCRIPTION_PRICE_OUT) || 5;
  return (inputTokens * pin + outputTokens * pout) / 1_000_000;
}

// ---- the source text the model sees (and that evidence may quote)
export type SourceParts = { category: string | null; title: string; text: string };
export const buildSource = (p: SourceParts) => `Категория: ${p.category?.trim() || "(нет)"}\nНазвание: ${p.title}\nТекст: ${p.text}`;

/** Main text of a detail page: <main> or <article> if there is one, page chrome removed, capped at 6000 characters. */
export function mainText(html: string): string {
  const pick = html.match(/<main\b[\s\S]*?<\/main>/i) ?? html.match(/<article\b[\s\S]*?<\/article>/i);
  return htmlToText(pick ? pick[0] : html, MAX_SOURCE_TEXT);
}

/** A rubric the page itself states (article:section / category meta / JSON-LD genre). Only what is written there, never inferred. */
export function pageCategory(html: string): string | null {
  const meta = html.match(/<meta[^>]+(?:property|name)=["'](?:article:section|category|genre)["'][^>]*content=["']([^"']{2,60})["']/i) ?? html.match(/<meta[^>]+content=["']([^"']{2,60})["'][^>]*(?:property|name)=["'](?:article:section|category|genre)["']/i);
  if (meta) return decodeEntities(meta[1]).trim();
  const ld = html.match(/"genre"\s*:\s*"([^"]{2,60})"/i);
  return ld ? decodeEntities(ld[1]).trim() : null;
}

// ---- verification (pure, tested)
const fold = (s: string) => s.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[“”«»]/g, '"').replace(/\s+/g, " ").trim();
export type Described = { summary: string; evidence: string[] };
export type Checked = { ok: true; summary: string; evidence: string[] } | { ok: false; reason: string };

export function validateDescription(out: unknown, parts: SourceParts): Checked {
  const o = out as Partial<Described> | null;
  const summary = typeof o?.summary === "string" ? o.summary.replace(/\s+/g, " ").trim() : "";
  if (!summary) return { ok: false, reason: "empty summary" }; // the model declined, or gave nothing
  if (summary.length > MAX_SUMMARY) return { ok: false, reason: `summary is ${summary.length} characters (max ${MAX_SUMMARY})` };
  if (/[<>]|https?:\/\//i.test(summary)) return { ok: false, reason: "summary contains markup or a link" };
  const letters = summary.match(/\p{L}/gu) ?? [];
  if (letters.filter((c) => /[Ѐ-ӿ]/.test(c)).length / Math.max(1, letters.length) < 0.5) return { ok: false, reason: "summary is not in Russian" };

  const evidence = Array.isArray(o?.evidence) ? o!.evidence.filter((e): e is string => typeof e === "string").map((e) => e.replace(/\s+/g, " ").trim()).filter(Boolean) : [];
  if (evidence.length < 1 || evidence.length > 3) return { ok: false, reason: "evidence must have 1 to 3 quotes" };
  const source = fold(buildSource(parts));
  for (const q of evidence) if (q.length > 300 || !source.includes(fold(q))) return { ok: false, reason: `evidence is not a verbatim quote of the source: "${q.slice(0, 60)}"` };

  // Numbers (dates, prices, years, counts written as digits) must come from the source.
  for (const d of summary.match(/\d+(?:[.,]\d+)?/g) ?? []) if (!new RegExp(`(?<![\\d])${d.replace(/[.,]/g, "[.,]")}(?![\\d])`).test(source)) return { ok: false, reason: `the number ${d} is not in the source` };

  // Genre. The title never counts as a statement of genre.
  const lede = parts.text.slice(0, 400);
  const catG = genresInSource(parts.category ?? "");
  const ledeG = genresInSource(lede);
  const bodyG = genresInSource(parts.text);
  const required = ledeG.size ? ledeG : catG; // the text wins over the category field; the category is only a tie-breaker
  const allowed = new Set(ledeG.size ? bodyG : [...bodyG, ...catG]);
  const first = genresInRussian(summary.split(/(?<=[.!?])\s/)[0] ?? summary);
  const all = genresInRussian(summary);
  if (required.size && ![...first].some((g) => required.has(g))) return { ok: false, reason: `the first sentence must name the genre the source states (${[...required].join(", ")})` };
  for (const g of all) if (!allowed.has(g)) return { ok: false, reason: `the genre "${g}" is not stated in the source (the title does not count)` };
  if (first.size && !evidence.some((q) => [...genresInSource(q)].some((g) => first.has(g)))) return { ok: false, reason: "no evidence quote contains the genre word" };

  // "instrumental", "vocal", "with orchestra", "in Italian", "with surtitles": only when the source says so.
  const noTitle = `${parts.category ?? ""}\n${parts.text}`;
  for (const c of CLARIFICATIONS) if (c.ru.test(summary) && !c.src.test(noTitle)) return { ok: false, reason: `"${summary.match(c.ru)![0]}" is not stated in the source` };

  return { ok: true, summary, evidence };
}

// ---- the model call
export type Usage = { input: number; output: number };
export async function callDescriptionModel(env: Env, source: string, f: typeof fetch = fetch): Promise<{ output: unknown; usage: Usage; model: string }> {
  const model = descriptionModel(env);
  const base = env.ANTHROPIC_API_BASE || "https://api.anthropic.com";
  const res = await f(`${base}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: 300, temperature: 0, system: SYSTEM, tools: [TOOL], tool_choice: { type: "tool", name: TOOL.name }, messages: buildMessages(source) }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Claude API HTTP ${res.status}`);
  const body = (await res.json()) as { content?: { type: string; input?: unknown }[]; usage?: { input_tokens?: number; output_tokens?: number } };
  return { output: body.content?.find((c) => c.type === "tool_use")?.input ?? null, usage: { input: body.usage?.input_tokens ?? 0, output: body.usage?.output_tokens ?? 0 }, model };
}

// ---- one event
// The page an event is described from: its own link, and for an exhibition without one, the venue's exhibitions page
// (the model only sees it if the exhibition's title is on that page).
export const PAGE_URL = "COALESCE(NULLIF(e.url, ''), CASE WHEN e.category = 'exhibition' THEN v.exhibitions_url END)";
export type Candidate = { id: string; title: string; url: string; city: City; primary_source_id: string | null; description_short: string | null; description_by: string | null; description_source_hash: string | null };
export type CallLog = { id: string; title: string; model: string; input: number; output: number; costUsd: number; result: "written" | "rejected" | "error"; reason?: string };
export type OneResult = { status: "written" | "rejected" | "skipped" | "error"; reason?: string; call?: CallLog; summary?: string; evidenceCount?: number };
export type DescribeCtx = { env: Env; fetcher: Fetcher; f?: typeof fetch; now: Date; force?: boolean };

async function sourceCategory(q: Queryable, eventId: string): Promise<string | null> {
  // the category label the source's own parser read for this event (kept in raw_events by the ingest)
  const r = await q.query(
    `SELECT r.raw_payload->>'category' AS c FROM raw_events r JOIN event_source_links l ON l.source_id = r.source_id AND l.source_url = r.source_url
     WHERE l.event_id = $1 AND r.raw_payload->>'category' IS NOT NULL ORDER BY r.fetched_at DESC LIMIT 1`,
    [eventId],
  );
  return r.rows[0]?.c ?? null;
}

export async function describeOne(db: Db, c: Candidate, ctx: DescribeCtx): Promise<OneResult> {
  if (!ctx.force && (c.description_by === "manual" || c.description_by === "user")) return { status: "skipped", reason: "description is manual/user" };
  const ok = await ctx.fetcher.allowed(c.url);
  if (ok !== true) return { status: "skipped", reason: ok === false ? "robots.txt disallows the page" : "robots.txt unreadable" };
  let html: string;
  try {
    const r = await ctx.fetcher.get(c.url, "text/html");
    if (r.status !== 200) return { status: "skipped", reason: `page returned HTTP ${r.status}` };
    html = r.text;
  } catch (e) {
    return { status: "skipped", reason: `fetch failed: ${(e as Error).message}` };
  }
  const text = mainText(html);
  if (text.length < 80) return { status: "skipped", reason: "page text is too short" };
  if (!normalize_title(text).includes(normalize_title(c.title))) return { status: "skipped", reason: "the title is not on the page (wrong page?)" };
  const hash = sha256(text);
  if (!ctx.force && c.description_source_hash === hash) return { status: "skipped", reason: "page text unchanged since the last attempt" };

  const parts: SourceParts = { category: (await sourceCategory(db, c.id)) ?? pageCategory(html), title: c.title, text };
  let res: Awaited<ReturnType<typeof callDescriptionModel>>;
  try {
    res = await callDescriptionModel(ctx.env, buildSource(parts), ctx.f);
  } catch (e) {
    return { status: "error", reason: (e as Error).message, call: { id: c.id, title: c.title, model: descriptionModel(ctx.env), input: 0, output: 0, costUsd: 0, result: "error", reason: (e as Error).message } };
  }
  const costUsd = estimateCostUsd(ctx.env, res.usage.input, res.usage.output);
  const log = (result: CallLog["result"], reason?: string): CallLog => ({ id: c.id, title: c.title, model: res.model, input: res.usage.input, output: res.usage.output, costUsd, result, reason });
  const v = validateDescription(res.output, parts);
  if (!v.ok) {
    // remember the attempt (so the same page is not tried again until it changes), leave the description empty
    await db.query(
      `UPDATE events SET description_source_url = $2, description_source_hash = $3, description_generated_at = $4, description_prompt_version = $5, description_evidence = NULL, updated_at = now() WHERE id = $1`,
      [c.id, c.url, hash, ctx.now, PROMPT_VERSION],
    );
    return { status: "rejected", reason: v.reason, call: log("rejected", v.reason) };
  }
  const w = await db.query(
    `UPDATE events SET description_short = $2, description_evidence = $3::jsonb, description_source_url = $4, description_source_hash = $5, description_by = 'llm',
       description_generated_at = $6, description_prompt_version = $7, updated_at = now()
     WHERE id = $1 AND (description_by IS NULL OR description_by = 'llm') AND (description_short IS NULL OR description_short = '' OR ($8 AND description_by = 'llm'))`,
    [c.id, v.summary, JSON.stringify(v.evidence), c.url, hash, ctx.now, PROMPT_VERSION, ctx.force === true],
  );
  if (!w.rowCount) return { status: "skipped", reason: "the event was given a description meanwhile", call: log("rejected", "not written: description appeared meanwhile") };
  return { status: "written", summary: v.summary, evidenceCount: v.evidence.length, call: log("written") };
}

// ---- the pass after an ingest
export type DescribeReport = { model: string; promptVersion: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number; written: number; rejected: number; skipped: number; errors: number; capped: boolean; details: CallLog[]; notes: string[] };
export type PassOptions = { env?: Env; fetcher?: Fetcher; f?: typeof fetch; now?: Date; city?: City; maxCalls?: number };

export type SourceUsage = Map<string, { calls: number; input: number; output: number; cost: number }>;
/** Tokens and estimated cost go to the latest ingestion_runs row of each event's source (a new row when the source has none). */
export async function recordUsage(db: Db, perSource: SourceUsage): Promise<void> {
  await inTx(db, async (q) => {
    for (const [sourceId, s] of perSource) {
      const u = await q.query(
        `UPDATE ingestion_runs SET description_calls = description_calls + $2, input_tokens = input_tokens + $3, output_tokens = output_tokens + $4, est_cost_usd = est_cost_usd + $5
         WHERE id = (SELECT id FROM ingestion_runs WHERE source_id = $1 ORDER BY started_at DESC LIMIT 1)`,
        [sourceId, s.calls, s.input, s.output, s.cost],
      );
      if (!u.rowCount) {
        await q.query(
          "INSERT INTO ingestion_runs (source_id, status, finished_at, description_calls, input_tokens, output_tokens, est_cost_usd) VALUES ($1,'ok',now(),$2,$3,$4,$5)",
          [sourceId, s.calls, s.input, s.output, s.cost],
        );
      }
    }
  });
}

export async function describePass(db: Db, o: PassOptions = {}): Promise<DescribeReport | null> {
  const env = o.env ?? process.env;
  if (!env.ANTHROPIC_API_KEY) return null; // no key: the step is skipped silently
  const now = o.now ?? new Date();
  const max = o.maxCalls ?? maxCallsPerRun(env);
  const fetcher = o.fetcher ?? createFetcher();
  const rep: DescribeReport = { model: descriptionModel(env), promptVersion: PROMPT_VERSION, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, written: 0, rejected: 0, skipped: 0, errors: 0, capped: false, details: [], notes: [] };
  const rows = (
    await db.query(
      `SELECT e.id, e.title, ${PAGE_URL} AS url, e.city, e.primary_source_id, e.description_short, e.description_by, e.description_source_hash FROM events e LEFT JOIN venues v ON v.id = e.venue_id
       WHERE e.status IN ('ok', 'needs_review') AND (e.description_short IS NULL OR e.description_short = '') AND ${PAGE_URL} IS NOT NULL
         AND e.submitted_by_telegram_id IS NULL                       -- never fetch links typed in by users
         AND (e.description_by IS NULL OR e.description_by NOT IN ('manual', 'user'))
         AND (e.permanent OR v.type = 'permanent_place' OR COALESCE(e.end_at, e.start_at) >= $1)
         AND (e.description_generated_at IS NULL OR e.description_generated_at < $1::timestamptz - interval '${RECHECK_AFTER_DAYS} days')
         AND ($2::text IS NULL OR e.city = $2)
       ORDER BY e.start_at LIMIT 300`,
      [now, o.city ?? null],
    )
  ).rows as Candidate[];
  const perSource = new Map<string, { calls: number; input: number; output: number; cost: number }>();
  let failures = 0;
  for (const c of rows) {
    if (rep.calls >= max) {
      rep.capped = true;
      break;
    }
    if (!/^https?:\/\//i.test(c.url)) continue;
    const r = await describeOne(db, c, { env, fetcher, f: o.f, now });
    if (r.status === "skipped") {
      rep.skipped++;
      continue;
    }
    rep.calls++;
    if (r.call) {
      rep.details.push(r.call);
      rep.inputTokens += r.call.input;
      rep.outputTokens += r.call.output;
      rep.costUsd += r.call.costUsd;
      if (c.primary_source_id) {
        const s = perSource.get(c.primary_source_id) ?? { calls: 0, input: 0, output: 0, cost: 0 };
        perSource.set(c.primary_source_id, { calls: s.calls + 1, input: s.input + r.call.input, output: s.output + r.call.output, cost: s.cost + r.call.costUsd });
      }
    }
    if (r.status === "written") {
      rep.written++;
      failures = 0;
    } else if (r.status === "rejected") {
      rep.rejected++;
      failures = 0;
    } else {
      rep.errors++;
      if (++failures >= 3) {
        rep.notes.push("stopped after 3 API errors in a row");
        break;
      }
    }
  }
  await recordUsage(db, perSource);
  rep.costUsd = Math.round(rep.costUsd * 100_000) / 100_000;
  return rep;
}

// ---- admin helpers (/describe, /redescribe, /describe_info)
export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
/** Full id, or a unique prefix of at least 8 hex characters. */
export async function findEventId(q: Queryable, ref: string): Promise<string | null> {
  const r = ref.trim().toLowerCase();
  if (isUuid(r)) return (await q.query("SELECT id FROM events WHERE id = $1", [r])).rows[0]?.id ?? null;
  if (!/^[0-9a-f]{8,32}$/.test(r)) return null;
  const rows = (await q.query("SELECT id FROM events WHERE id::text LIKE $1 LIMIT 2", [`${r}%`])).rows;
  return rows.length === 1 ? rows[0].id : null;
}

export async function setManualDescription(q: Queryable, id: string, text: string, now = new Date()): Promise<{ ok: true } | { ok: false; reason: string }> {
  const t = text.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return { ok: false, reason: "пустой текст" };
  if (t.length > MAX_SUMMARY) return { ok: false, reason: `слишком длинно: ${t.length} из ${MAX_SUMMARY} символов` };
  if (/[<>]/.test(t)) return { ok: false, reason: "без HTML-тегов, пожалуйста" };
  const r = await q.query(
    `UPDATE events SET description_short = $2, description_by = 'manual', description_evidence = NULL, description_generated_at = $3, updated_at = now() WHERE id = $1`,
    [id, t, now],
  );
  return r.rowCount ? { ok: true } : { ok: false, reason: "событие не найдено" };
}

export async function describeInfo(q: Queryable, id: string) {
  const r = await q.query(
    `SELECT title, description_short, description_by, description_evidence, description_source_url, description_source_hash, description_generated_at, description_prompt_version FROM events WHERE id = $1`,
    [id],
  );
  return r.rows[0] ?? null;
}

/** Re-run the model for one event now, ignoring the unchanged-hash rule. Never touches manual/user descriptions. */
export async function redescribe(db: Db, id: string, ctx: Omit<DescribeCtx, "force"> & { fetcher?: Fetcher }): Promise<OneResult> {
  const r = await db.query(
    `SELECT e.id, e.title, ${PAGE_URL} AS url, e.city, e.primary_source_id, e.description_short, e.description_by, e.description_source_hash FROM events e LEFT JOIN venues v ON v.id = e.venue_id WHERE e.id = $1`,
    [id],
  );
  const c = r.rows[0] as Candidate | undefined;
  if (!c) return { status: "skipped", reason: "событие не найдено" };
  if (c.description_by === "manual" || c.description_by === "user") return { status: "skipped", reason: `описание задано вручную (${c.description_by}); поменяйте его через /describe` };
  if (c.description_short && c.description_by !== "llm") return { status: "skipped", reason: "описание взято из источника; перезаписать можно только через /describe" };
  if (!c.url) return { status: "skipped", reason: "у события нет ссылки на страницу" };
  if (!ctx.env.ANTHROPIC_API_KEY) return { status: "skipped", reason: "ANTHROPIC_API_KEY не задан" };
  return describeOne(db, c, { ...ctx, fetcher: ctx.fetcher ?? createFetcher(), force: true });
}
