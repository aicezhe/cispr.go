// Ingestion: sources -> adapters -> normalizeItem -> dedupe/merge -> events. Each source runs on its own;
// one failing source never stops the others. A dry run goes through the same code and rolls back.
import type { Db, Queryable } from "./db.ts";
import { getState, inTx, setState } from "./db.ts";
import { createFetcher, sha256, type Fetcher } from "./fetcher.ts";
import { ADAPTERS } from "./adapters/index.ts";
import type { Llm } from "./adapters/llm.ts";
import { fingerprint } from "./text.ts";
import { matchEvent, mergeFields, supersededRanges, type Existing, type RangeProbe } from "./merge.ts";
import { normalizeItem, type SourceCtx } from "./normalize.ts";
import { addDays, endOfRomeDay, parseDay, romeDate, startOfRomeDay } from "./time.ts";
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
    city: r.city as City,
    title: r.title,
    startAt: new Date(r.start_at),
    endAt: r.end_at ? new Date(r.end_at) : null,
    allDay: r.all_day,
    placeName: r.place_name,
    address: r.address,
    category: r.category as Category,
    priceType: r.price_type as PriceType,
    priceFrom: num(r.price_from),
    priceTo: num(r.price_to),
    url: r.url,
    descriptionShort: r.description_short,
    sourceUrl: "",
  };
}

const COLS = `e.id, e.fingerprint, e.status, e.city, e.title, e.start_at, e.end_at, e.all_day, e.place_name, e.address, e.category,
  e.price_type, e.price_from, e.price_to, e.url, e.description_short, COALESCE(s.trust_rank, 99) AS primary_rank`;

const PATCH_COLS: Record<string, string> = {
  title: "title", startAt: "start_at", endAt: "end_at", allDay: "all_day", placeName: "place_name", address: "address", category: "category",
  priceType: "price_type", priceFrom: "price_from", priceTo: "price_to", url: "url", descriptionShort: "description_short",
};

type Counters = { inserted: number; updated: number };

// One batch = one transaction. Order inside a batch is sequential so duplicates inside the batch merge too.
export async function upsertBatch(q: Queryable, src: SourceRow, runId: string | null, batch: { ev: NormEvent; raw: RawItem }[]): Promise<Counters> {
  const out: Counters = { inserted: 0, updated: 0 };
  const lo = new Date(Math.min(...batch.map((b) => b.ev.startAt.getTime())) - 2 * 86_400_000);
  const hi = new Date(Math.max(...batch.map((b) => b.ev.startAt.getTime())) + 2 * 86_400_000);
  const res = await q.query(
    `SELECT ${COLS} FROM events e LEFT JOIN event_sources s ON s.id = e.primary_source_id WHERE e.city = $1 AND e.start_at BETWEEN $2 AND $3`,
    [src.city, lo, hi],
  );
  const pool: Existing[] = res.rows.map(rowToExisting);

  for (const { ev, raw } of batch) {
    const m = matchEvent(ev, pool);
    let eventId: string;
    if (m.kind === "new") {
      const fp = fingerprint(ev.title, ev.placeName, ev.startAt);
      const r = await q.query(
        `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, address, category, price_type, price_from, price_to, url, description_short, fingerprint, primary_source_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT (fingerprint) DO NOTHING RETURNING id`,
        [ev.city, ev.title, ev.startAt, ev.endAt, ev.allDay, ev.placeName, ev.address, ev.category, ev.priceType, ev.priceFrom, ev.priceTo, ev.url, ev.descriptionShort, fp, src.id],
      );
      if (!r.rows[0]) continue; // lost a race with a parallel run; the next run merges it
      eventId = r.rows[0].id;
      pool.push({ ...ev, id: eventId, fingerprint: fp, status: "ok", primaryRank: src.trust_rank });
      out.inserted++;
    } else {
      const t = m.target;
      eventId = t.id;
      const { patch, takesPrimary } = mergeFields(t, ev, src.trust_rank);
      const sets: string[] = [];
      const vals: unknown[] = [];
      for (const [k, v] of Object.entries(patch)) {
        vals.push(v);
        sets.push(`${PATCH_COLS[k]} = $${vals.length}`);
      }
      if (m.kind === "review" && t.status === "ok") sets.push(`status = 'needs_review'`);
      if (takesPrimary) {
        vals.push(src.id);
        sets.push(`primary_source_id = $${vals.length}`);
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
};

export async function runSource(db: Db, src: SourceRow, o: RunOptions): Promise<SourceReport> {
  const now = o.now ?? new Date();
  const rep: SourceReport = { source: src.name, city: src.city, status: "ok", fetched: 0, parsed: 0, inserted: 0, updated: 0, rejected: 0, reasons: [], notes: [] };
  const gate = gateReason(src);
  if (gate) return { ...rep, status: "skipped", skipped: gate };

  const fetcher = o.fetcher ?? createFetcher();
  const adapter = ADAPTERS[String(src.fetch_config.adapter)];
  const run = o.dry ? null : (await db.query("INSERT INTO ingestion_runs (source_id) VALUES ($1) RETURNING id", [src.id])).rows[0].id;
  let pages = 0;
  try {
    const result = await adapter({
      source: src,
      window: o.window,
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
      const v = normalizeItem(raw, ctx, o.window, now);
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
        const c = await inTx(db, (q) => upsertBatch(q, src, run, good.slice(i, i + size)), !!o.dry);
        rep.inserted += c.inserted;
        rep.updated += c.updated;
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

export type IngestReport = { window: { from: string; to: string }; backfill: boolean; dry: boolean; sources: SourceReport[]; superseded: number };

export async function runIngest(
  db: Db,
  o: { city?: City; from?: string; to?: string; dry?: boolean; now?: Date; fetcher?: Fetcher; llm?: Llm | null; horizonEnd?: string; onlySource?: string; batchSize?: number },
): Promise<IngestReport> {
  const now = o.now ?? new Date();
  const w = await resolveWindow(db, { from: o.from, to: o.to, now, horizonEnd: o.horizonEnd });
  const fetcher = o.fetcher ?? createFetcher();
  const sources = (await loadSources(db, o.city)).filter((s) => !o.onlySource || s.name === o.onlySource);
  const reports: SourceReport[] = [];
  for (const s of sources) {
    try {
      reports.push(await runSource(db, s, { window: w, now, dry: o.dry, fetcher, llm: o.llm, batchSize: o.batchSize }));
    } catch (e) {
      reports.push({ source: s.name, city: s.city, status: "failed", fetched: 0, parsed: 0, inserted: 0, updated: 0, rejected: 0, reasons: [], notes: [], error: (e as Error).message });
    }
  }
  let superseded = 0;
  for (const c of new Set(sources.map((s) => s.city))) superseded += await supersedePass(db, c, !!o.dry);
  if (!o.dry && w.backfill && reports.some((r) => r.status === "ok")) await setState(db, "ingest:backfill_done", { at: now.toISOString(), to: romeDate(w.to) });
  return { window: { from: romeDate(w.from), to: romeDate(w.to) }, backfill: w.backfill, dry: !!o.dry, sources: reports, superseded };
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
