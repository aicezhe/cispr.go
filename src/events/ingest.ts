// Ingestion: sources -> adapters -> normalizeItem -> dedupe/merge -> events. Each source runs on its own;
// one failing source never stops the others. A dry run goes through the same code and rolls back.
import type { Db, Queryable } from "./db.ts";
import { getState, inTx, setState } from "./db.ts";
import { createFetcher, sha256, type Fetcher } from "./fetcher.ts";
import { ADAPTERS } from "./adapters/index.ts";
import type { Llm } from "./adapters/llm.ts";
import { fingerprint } from "./text.ts";
import { matchEvent, matchExhibition, mergeFields, supersededRanges, type Existing, type RangeProbe } from "./merge.ts";
import { normalizeItem, type SourceCtx } from "./normalize.ts";
import { addDays, endOfRomeDay, parseDay, romeDate, startOfRomeDay } from "./time.ts";
import { sendAdmin } from "./tg.ts";
import { describePass, type DescribeReport, type PassOptions } from "./describe.ts";
import { createPageCache } from "./pageCache.ts";
import { pricePass, type PricePassOptions, type PriceReport } from "./prices.ts";
import type { Env } from "./types.ts";
import type { Category, City, NormEvent, PriceType, RawItem, SourceRow, Window } from "./types.ts";

export const BATCH_SIZE = 100;
export const ROLLING_DAYS = 60;

// ---- window ------------------------------------------------------------------------------------
export async function resolveWindow(db: Queryable, o: { from?: string; to?: string; now: Date; horizonEnd?: string }): Promise<Window & { backfill: boolean }> {
  const from = o.from ? startOfRomeDay(parseDay(o.from)) : startOfRomeDay(o.now);
  const horizon = endOfRomeDay(parseDay(o.horizonEnd || "2027-01-31"));
  if (o.to) return { from, to: endOfRomeDay(parseDay(o.to)), backfill: false };
  const done = await getState<{ at: string }>(db, "ingest:backfill_done");
  // First run ever: fill everything up to the horizon. After that: a rolling window.
  if (!done) return { from, to: horizon, backfill: true };
  return { from, to: endOfRomeDay(addDays(from, ROLLING_DAYS)), backfill: false };
}

// ---- gating --------------------------------------------------------------------------------------
// A source is fetched only when a human has enabled it, checked its terms, and robots allow it.
export function gateReason(s: SourceRow): string | null {
  if (s.fetch_method === "manual") return "manual source (nothing to fetch)";
  if (s.status !== "active") return `status is ${s.status}`;
  if (!s.enabled) return "enabled=false";
  if (!s.terms_checked_at) return "terms_checked_at is not set";
  if (s.robots_ok === false) return "robots_ok=false";
  if (!s.base_url) return "no verified base_url";
  if (!s.fetch_config?.adapter || !ADAPTERS[String(s.fetch_config.adapter)]) return "no adapter configured";
  return null;
}

export type SourceReport = {
  source: string;
  city: City;
  status: "ok" | "partial" | "failed" | "skipped" | "dry";
  skipped?: string;
  fetched: number;
  parsed: number;
  inserted: number;
  updated: number;
  rejected: number;
  reasons: string[];
  notes: string[];
  error?: string;
};

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
export function rowToExisting(r: any): Existing { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    id: r.id,
    fingerprint: r.fingerprint,
    status: r.status,
    primaryRank: r.primary_rank ?? 99,
    primarySourceId: r.primary_source_id ?? null,
    venueId: r.venue_id ?? null,
    city: r.city as City,
    title: r.title,
    startAt: new Date(r.start_at),
    endAt: r.end_at ? new Date(r.end_at) : null,
    allDay: r.all_day,
    placeName: r.place_name,
    address: r.address,
    category: r.category as Category,
    // a model-read price counts as empty: a source's own price replaces it
    priceBy: r.price_by ?? null,
    priceType: (r.price_by === "llm" ? "unknown" : r.price_type) as PriceType,
    priceFrom: r.price_by === "llm" ? null : num(r.price_from),
    priceTo: r.price_by === "llm" ? null : num(r.price_to),
    priceReduced: r.price_by === "llm" ? null : num(r.price_reduced),
    priceWeekend: r.price_by === "llm" ? null : num(r.price_weekend),
    url: r.url,
    descriptionShort: r.description_by === "llm" ? null : r.description_short, // a model text counts as empty: a source's own text replaces it
    descriptionBy: r.description_by ?? null,
    sourceUrl: "",
  };
}

const COLS = `e.id, e.fingerprint, e.status, e.city, e.title, e.start_at, e.end_at, e.all_day, e.place_name, e.address, e.category,
  e.price_type, e.price_from, e.price_to, e.price_reduced, e.price_weekend, e.price_by, e.url, e.description_short, e.description_by, e.primary_source_id, e.venue_id, COALESCE(s.trust_rank, 99) AS primary_rank`;

const PATCH_COLS: Record<string, string> = {
  title: "title", startAt: "start_at", endAt: "end_at", allDay: "all_day", placeName: "place_name", address: "address", category: "category",
  priceType: "price_type", priceFrom: "price_from", priceTo: "price_to", priceReduced: "price_reduced", priceWeekend: "price_weekend", url: "url", descriptionShort: "description_short",
};

export type ExhibitionNote = { kind: "new" | "dates"; id: string; title: string; place: string; start: Date; end: Date | null; url: string | null; oldStart?: Date; oldEnd?: Date | null };
type Counters = { inserted: number; updated: number; notes: ExhibitionNote[] };
export type UpsertOpts = { exhibition?: boolean; venueId?: string | null };

// One batch = one transaction. Order inside a batch is sequential so duplicates inside the batch merge too.
export async function upsertBatch(q: Queryable, src: SourceRow, runId: string | null, batch: { ev: NormEvent; raw: RawItem }[], opts: UpsertOpts = {}): Promise<Counters> {
  const out: Counters = { inserted: 0, updated: 0, notes: [] };
  const lo = new Date(Math.min(...batch.map((b) => b.ev.startAt.getTime())) - 2 * 86_400_000);
  const hi = new Date(Math.max(...batch.map((b) => b.ev.startAt.getTime())) + 2 * 86_400_000);
  // Exhibitions are matched by title + place, not by date, so all recent exhibitions of the city are candidates.
  const res = opts.exhibition
    ? await q.query(
        `SELECT ${COLS} FROM events e LEFT JOIN event_sources s ON s.id = e.primary_source_id
         WHERE e.city = $1 AND e.category = 'exhibition' AND COALESCE(e.end_at, e.start_at) >= now() - interval '60 days'`,
        [src.city],
      )
    : await q.query(`SELECT ${COLS} FROM events e LEFT JOIN event_sources s ON s.id = e.primary_source_id WHERE e.city = $1 AND e.start_at BETWEEN $2 AND $3`, [src.city, lo, hi]);
  const pool: Existing[] = res.rows.map(rowToExisting);

  for (const { ev, raw } of batch) {
    const m = opts.exhibition ? matchExhibition(ev, pool) : matchEvent(ev, pool);
    let eventId: string;
    if (m.kind === "new") {
      const fp = fingerprint(ev.title, ev.placeName, ev.startAt);
      const r = await q.query(
        `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, address, category, price_type, price_from, price_to, price_reduced, price_weekend, url, description_short, fingerprint, primary_source_id, status, venue_id, price_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$18,$19,$12,$13,$14,$15,$16,$17, CASE WHEN $9 = 'unknown' THEN NULL ELSE 'source' END) ON CONFLICT (fingerprint) DO NOTHING RETURNING id`,
        [ev.city, ev.title, ev.startAt, ev.endAt, ev.allDay, ev.placeName, ev.address, ev.category, ev.priceType, ev.priceFrom, ev.priceTo, ev.url, ev.descriptionShort, fp, src.id, opts.exhibition ? "needs_review" : "ok", opts.venueId ?? null, ev.priceReduced ?? null, ev.priceWeekend ?? null],
      );
      if (!r.rows[0]) continue; // lost a race with a parallel run; the next run merges it
      eventId = r.rows[0].id;
      pool.push({ ...ev, id: eventId, fingerprint: fp, status: opts.exhibition ? "needs_review" : "ok", primaryRank: src.trust_rank, primarySourceId: src.id });
      out.inserted++;
      // a NEW exhibition is hidden until the admin looks at it
      if (opts.exhibition) out.notes.push({ kind: "new", id: eventId, title: ev.title, place: ev.placeName, start: ev.startAt, end: ev.endAt, url: ev.url });
    } else {
      const t = m.target!;
      eventId = t.id;
      // The same venue page may legitimately move its own dates: for exhibitions it outranks its earlier self.
      const rank = opts.exhibition && t.primarySourceId === src.id ? t.primaryRank - 1 : src.trust_rank;
      const { patch, takesPrimary } = mergeFields(t, ev, rank);
      if (opts.exhibition && (patch.startAt || patch.endAt) && t.status !== "rejected") {
        const moved = (patch.startAt && patch.startAt.getTime() !== t.startAt.getTime()) || (patch.endAt && patch.endAt.getTime() !== (t.endAt?.getTime() ?? -1));
        if (moved) out.notes.push({ kind: "dates", id: t.id, title: t.title, place: t.placeName, start: patch.startAt ?? t.startAt, end: patch.endAt ?? t.endAt, url: ev.url ?? t.url, oldStart: t.startAt, oldEnd: t.endAt });
      }
      const sets: string[] = [];
      const vals: unknown[] = [];
      // a hand-written (admin/user) description is never replaced by a source one; a source text replaces an LLM one
      const handWritten = t.descriptionBy === "manual" || t.descriptionBy === "user";
      if (patch.descriptionShort !== undefined && handWritten) patch.descriptionShort = undefined;
      // a price typed by a person is never replaced; a source price replaces a model-read one and clears its provenance
      const priceKeys = ["priceType", "priceFrom", "priceTo", "priceReduced", "priceWeekend"] as const;
      if (t.priceBy === "manual" || t.priceBy === "user") for (const k of priceKeys) patch[k] = undefined;
      const pricePatched = priceKeys.some((k) => patch[k] !== undefined);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        vals.push(v);
        sets.push(`${PATCH_COLS[k]} = $${vals.length}`);
      }
      if (patch.descriptionShort !== undefined) {
        sets.push(`description_by = NULL, description_evidence = NULL, description_source_url = NULL, description_source_hash = NULL, description_generated_at = NULL, description_prompt_version = NULL`);
      }
      if (pricePatched) sets.push(`price_by = 'source', price_evidence = NULL, price_source_url = NULL, price_source_hash = NULL, price_source_kind = NULL, price_checked_at = NULL, price_prompt_version = NULL, price_note = NULL`);
      if (m.kind === "review" && t.status === "ok") sets.push(`status = 'needs_review'`);
      if (takesPrimary) {
        vals.push(src.id);
        sets.push(`primary_source_id = $${vals.length}`);
      }
      if (opts.venueId && !t.venueId) {
        vals.push(opts.venueId);
        sets.push(`venue_id = $${vals.length}`);
      }
      const merged = { ...t, ...patch } as Existing;
      const fp = fingerprint(merged.title, merged.placeName, merged.startAt);
      if (fp !== t.fingerprint && !pool.some((p) => p.fingerprint === fp)) {
        vals.push(fp);
        sets.push(`fingerprint = $${vals.length}`);
        merged.fingerprint = fp;
      }
      if (sets.length) {
        vals.push(t.id);
        await q.query(`UPDATE events SET ${sets.join(", ")}, updated_at = now() WHERE id = $${vals.length}`, vals);
        Object.assign(t, merged, { status: m.kind === "review" && t.status === "ok" ? "needs_review" : t.status, primaryRank: takesPrimary ? src.trust_rank : t.primaryRank });
        out.updated++;
      }
    }
    await q.query(
      `INSERT INTO event_source_links (event_id, source_id, source_url) VALUES ($1,$2,$3)
       ON CONFLICT (event_id, source_id, source_url) DO UPDATE SET seen_at = now()`,
      [eventId, src.id, ev.sourceUrl],
    );
    const payload = { ...raw, description: raw.description ? raw.description.slice(0, 200) : null };
    await q.query(
      `INSERT INTO raw_events (source_id, run_id, source_url, raw_payload, content_hash) VALUES ($1,$2,$3,$4::jsonb,$5)
       ON CONFLICT (source_id, source_url, content_hash) DO NOTHING`,
      [src.id, runId, ev.sourceUrl, JSON.stringify(payload), sha256(JSON.stringify(payload))],
    );
  }
  return out;
}

export type RunOptions = {
  window: Window;
  now?: Date;
  dry?: boolean;
  fetcher?: Fetcher;
  llm?: Llm | null;
  batchSize?: number;
  // called after a real (non-dry) run with the new / moved exhibitions; runIngest wires it to admin DMs
  notify?: (notes: ExhibitionNote[]) => Promise<void>;
};

export async function runSource(db: Db, src: SourceRow, o: RunOptions): Promise<SourceReport> {
  const now = o.now ?? new Date();
  const rep: SourceReport = { source: src.name, city: src.city, status: "ok", fetched: 0, parsed: 0, inserted: 0, updated: 0, rejected: 0, reasons: [], notes: [] };
  const gate = gateReason(src);
  if (gate) return { ...rep, status: "skipped", skipped: gate };

  const fetcher = o.fetcher ?? createFetcher();
  const adapter = ADAPTERS[String(src.fetch_config.adapter)];
  const isExhibitions = src.fetch_config.exhibitions === true;
  // Exhibitions last for months: judge them against "now .. +2 years", whatever window the daily ingest uses.
  const window: Window = isExhibitions ? { from: startOfRomeDay(now), to: addDays(now, 730) } : o.window;
  const venueId = isExhibitions ? ((await db.query("SELECT id FROM venues WHERE source_id = $1", [src.id])).rows[0]?.id ?? null) : null;
  const notes: ExhibitionNote[] = [];
  const run = o.dry ? null : (await db.query("INSERT INTO ingestion_runs (source_id) VALUES ($1) RETURNING id", [src.id])).rows[0].id;
  let pages = 0;
  try {
    const result = await adapter({
      source: src,
      window,
      now,
      fetcher,
      llm: o.llm ?? null,
      notes: rep.notes,
      get: async (url, accept) => {
        const ok = await fetcher.allowed(url);
        if (ok !== true) {
          rep.notes.push(ok === false ? `robots.txt disallows ${url}` : `robots.txt unreadable for ${url}; not fetched`);
          return null;
        }
        const r = await fetcher.get(url, accept);
        pages++;
        return { status: r.status, text: r.text, hash: r.hash };
      },
      isUnchanged: async (url, hash) => {
        const r = await db.query("SELECT 1 FROM raw_events WHERE source_id = $1 AND source_url = $2 AND content_hash = $3 LIMIT 1", [src.id, url, hash]);
        return !!r.rows[0];
      },
    });
    rep.fetched = pages || result.pages;
    rep.parsed = result.items.length;

    const ctx: SourceCtx = {
      city: src.city,
      domain: src.domain,
      fetchMethod: src.fetch_method,
      defaultPlace: (src.fetch_config.defaultPlace as string) ?? null,
      defaultAddress: (src.fetch_config.defaultAddress as string) ?? null,
      categoryMap: (src.fetch_config.categoryMap as Record<string, Category>) ?? undefined,
    };
    const good: { ev: NormEvent; raw: RawItem }[] = [];
    for (const raw of result.items) {
      const v = normalizeItem(raw, ctx, window, now);
      if (v.ok) good.push({ ev: v.event, raw });
      else {
        rep.rejected++;
        if (rep.reasons.length < 25) rep.reasons.push(`${raw.title?.slice(0, 60)}: ${v.reason}`);
      }
    }

    // Batches of 100, one transaction each. A dry run executes the same SQL and rolls every batch back.
    const size = o.batchSize ?? BATCH_SIZE;
    let failedBatches = 0;
    for (let i = 0; i < good.length; i += size) {
      try {
        const c = await inTx(db, (q) => upsertBatch(q, src, run, good.slice(i, i + size), { exhibition: isExhibitions, venueId }), !!o.dry);
        rep.inserted += c.inserted;
        rep.updated += c.updated;
        notes.push(...c.notes);
      } catch (e) {
        failedBatches++;
        rep.error = `batch ${i / size + 1}: ${(e as Error).message}`;
      }
    }
    rep.status = o.dry ? "dry" : failedBatches === 0 ? "ok" : failedBatches * size >= good.length ? "failed" : "partial";
  } catch (e) {
    rep.status = o.dry ? "dry" : "failed";
    rep.error = (e as Error).message;
    if (o.dry) rep.notes.push(`failed: ${rep.error}`);
  }

  if (!o.dry) {
    if (notes.length && o.notify) await o.notify(notes).catch((e) => rep.notes.push(`admin notification failed: ${(e as Error).message}`));
    await db.query(
      "UPDATE ingestion_runs SET finished_at = now(), status = $2, fetched = $3, parsed = $4, inserted = $5, updated = $6, rejected = $7, error = $8 WHERE id = $1",
      [run, rep.status, rep.fetched, rep.parsed, rep.inserted, rep.updated, rep.rejected, rep.error ?? null],
    );
    await db.query(
      `UPDATE event_sources SET last_run_at = now(), last_run_status = $2, last_error = $3,
         events_30d = (SELECT count(DISTINCT l.event_id) FROM event_source_links l JOIN events e ON e.id = l.event_id
                       WHERE l.source_id = $1 AND e.start_at BETWEEN now() AND now() + interval '30 days') WHERE id = $1`,
      [src.id, rep.status, rep.error ?? null],
    );
  }
  return rep;
}

const fmtDay = (d: Date) => `${romeDate(d).split("-").reverse().join(".")}`;
// Admin DMs for exhibitions: a new one waits (needs_review) for «Показать» / «Скрыть»; moved dates are only reported.
export function exhibitionNotifier(env: Env = process.env, f?: typeof fetch) {
  return async (notes: ExhibitionNote[]) => {
    for (const n of notes) {
      const dates = `${fmtDay(n.start)}${n.end ? ` – ${fmtDay(n.end)}` : ""}`;
      const where = n.place ? `\n📍 ${n.place}` : "";
      const link = n.url ? `\n${n.url}` : "";
      if (n.kind === "new") {
        await sendAdmin(`🆕 Новая выставка?\n${n.title}\n🗓 ${dates}${where}${link}`, [[{ text: "Показать", callback_data: `ev:show:${n.id}` }, { text: "Скрыть", callback_data: `ev:hide:${n.id}` }]], env, f);
      } else {
        await sendAdmin(`📅 Изменились даты выставки\n${n.title}\nбыло: ${fmtDay(n.oldStart!)}${n.oldEnd ? ` – ${fmtDay(n.oldEnd)}` : ""}\nстало: ${dates}${where}${link}`, undefined, env, f);
      }
    }
  };
}

export async function loadSources(db: Queryable, city?: City): Promise<SourceRow[]> {
  const r = await db.query("SELECT * FROM event_sources WHERE ($1::text IS NULL OR city = $1) ORDER BY city, trust_rank, name", [city ?? null]);
  return r.rows as SourceRow[];
}

// A broad press item "Mercatino, 1-20 Dec" next to precise per-day items from a better source: keep the precise one.
export async function supersedePass(db: Db, city: City, dry: boolean): Promise<number> {
  return inTx(db, async (q) => {
    const r = await q.query(
      `SELECT e.id, e.title, e.place_name, e.start_at, e.end_at, COALESCE(s.trust_rank, 99) AS rank
       FROM events e LEFT JOIN event_sources s ON s.id = e.primary_source_id
       WHERE e.city = $1 AND e.status IN ('ok', 'needs_review') AND e.submitted_by_telegram_id IS NULL AND e.start_at >= now() - interval '1 day'`,
      [city],
    );
    const probes: RangeProbe[] = r.rows.map((x) => ({ id: x.id, title: x.title, placeName: x.place_name, startAt: new Date(x.start_at), endAt: x.end_at ? new Date(x.end_at) : null, rank: x.rank }));
    const ids = supersededRanges(probes);
    if (ids.length) await q.query("UPDATE events SET status = 'rejected', updated_at = now() WHERE id = ANY($1::uuid[])", [ids]);
    return ids.length;
  }, dry);
}

export type IngestReport = { window: { from: string; to: string }; backfill: boolean; dry: boolean; sources: SourceReport[]; superseded: number; descriptions: DescribeReport | null; prices: PriceReport | null };

export async function runIngest(
  db: Db,
  o: { city?: City; from?: string; to?: string; dry?: boolean; now?: Date; fetcher?: Fetcher; llm?: Llm | null; horizonEnd?: string; onlySource?: string; batchSize?: number; notify?: (n: ExhibitionNote[]) => Promise<void>; cadence?: "daily" | "weekly"; describe?: PassOptions | false; prices?: PricePassOptions | false },
): Promise<IngestReport> {
  const now = o.now ?? new Date();
  const w = await resolveWindow(db, { from: o.from, to: o.to, now, horizonEnd: o.horizonEnd });
  const fetcher = o.fetcher ?? createFetcher();
  const sources = (await loadSources(db, o.city)).filter((s) => (!o.onlySource || s.name === o.onlySource) && (!o.cadence || (s.fetch_config.cadence ?? "daily") === o.cadence));
  const reports: SourceReport[] = [];
  for (const s of sources) {
    try {
      reports.push(await runSource(db, s, { window: w, now, dry: o.dry, fetcher, llm: o.llm, batchSize: o.batchSize, notify: o.notify }));
    } catch (e) {
      reports.push({ source: s.name, city: s.city, status: "failed", fetched: 0, parsed: 0, inserted: 0, updated: 0, rejected: 0, reasons: [], notes: [], error: (e as Error).message });
    }
  }
  let superseded = 0;
  for (const c of new Set(sources.map((s) => s.city))) superseded += await supersedePass(db, c, !!o.dry);
  if (!o.dry && w.backfill && reports.some((r) => r.status === "ok")) await setState(db, "ingest:backfill_done", { at: now.toISOString(), to: romeDate(w.to) });
  // description enrichment: real runs only; without ANTHROPIC_API_KEY it returns null and nothing happens
  // one fetch per page and run: the description step and the price step read the same cached pages
  const pages = createPageCache(db, fetcher);
  let descriptions: DescribeReport | null = null;
  if (!o.dry && o.describe !== false) {
    try {
      descriptions = await describePass(db, { fetcher, now, city: o.city, pages, ...(o.describe || {}) });
    } catch (e) {
      console.error("describe pass failed:", (e as Error).message);
    }
  }
  let prices: PriceReport | null = null;
  if (!o.dry && o.prices !== false) {
    try {
      prices = await pricePass(db, { fetcher, now, city: o.city, pages, ...(o.prices || {}) });
    } catch (e) {
      console.error("price pass failed:", (e as Error).message);
    }
  }
  return { window: { from: romeDate(w.from), to: romeDate(w.to) }, backfill: w.backfill, dry: !!o.dry, sources: reports, superseded, descriptions, prices };
}

// ---- monitoring ----------------------------------------------------------------------------------
export async function monitoringAlerts(db: Queryable, city: City, o: { now?: Date; minPerDay?: number } = {}): Promise<string[]> {
  const now = o.now ?? new Date();
  const min = o.minPerDay ?? 2;
  const alerts: string[] = [];
  const dead = await db.query(
    `SELECT s.name FROM event_sources s WHERE s.city = $1 AND s.status = 'active' AND s.enabled AND
       (SELECT count(*) FROM (SELECT parsed FROM ingestion_runs r WHERE r.source_id = s.id AND r.status IN ('ok','partial','failed') ORDER BY started_at DESC LIMIT 2) x WHERE x.parsed = 0) = 2`,
    [city],
  );
  for (const r of dead.rows) alerts.push(`Источник «${r.name}»: 0 событий в двух запусках подряд`);
  for (let i = 0; i < 3; i++) {
    const day = addDays(now, i);
    const r = await db.query("SELECT count(*)::int AS n FROM events WHERE city = $1 AND status = 'ok' AND start_at BETWEEN $2 AND $3", [city, startOfRomeDay(day), endOfRomeDay(day)]);
    if (r.rows[0].n < min) alerts.push(`${romeDate(day)}: только ${r.rows[0].n} событий (минимум ${min})`);
  }
  return alerts;
}
