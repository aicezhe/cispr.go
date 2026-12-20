// Test helper: a throwaway schema on TEST_DATABASE_URL with migration 0004 applied. Tests skip when it is not set.
import { readFileSync } from "node:fs";
import pg from "pg";
import type { Db } from "./db.ts";

export const TEST_URL = process.env.TEST_DATABASE_URL;

export async function makeDb(): Promise<{ db: Db & { end(): Promise<void>; begins: number }; drop(): Promise<void> }> {
  const schema = `evt_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Pool({ connectionString: TEST_URL, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({ connectionString: TEST_URL, options: `-c search_path=${schema}`, max: 3 });
  await pool.query(readFileSync(new URL("../../db/migrations/0004_events.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0005_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0006_bot_user_prefs.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0007_user_events.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0008_event_descriptions.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0009_price_reduced.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0010_exhibition_cards.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0011_prices_and_page_cache.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0012_club_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0013_suggest_drafts.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0014_cafe_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0015_cinema_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0016_walk_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0017_boardgame_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0018_sport_venues.up.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../db/migrations/0021_usage_events.up.sql", import.meta.url), "utf8"));
  const db = {
    begins: 0,
    query: (t: string, p?: unknown[]) => pool.query(t, p),
    async connect() {
      const c = await pool.connect();
      return {
        query: (t: string, p?: unknown[]) => {
          if (t === "BEGIN") db.begins++;
          return c.query(t, p);
        },
        release: () => c.release(),
      };
    },
    end: () => pool.end(),
  } as unknown as Db & { end(): Promise<void>; begins: number };
  return { db, async drop() { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); } };
}

export async function addSource(db: Db, o: Partial<{ city: string; name: string; domain: string; base_url: string; kind: string; fetch_method: string; trust_rank: number; status: string; enabled: boolean; terms: boolean; robots_ok: boolean | null; config: object }>) {
  const r = await db.query(
    `INSERT INTO event_sources (city, name, base_url, domain, kind, fetch_method, fetch_config, trust_rank, status, enabled, terms_checked_at, robots_ok)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10, CASE WHEN $11 THEN now() END, $12) RETURNING *`,
    [o.city ?? "parma", o.name ?? "S", o.base_url ?? null, o.domain ?? null, o.kind ?? "official_venue", o.fetch_method ?? "html", JSON.stringify(o.config ?? {}), o.trust_rank ?? 1, o.status ?? "active", o.enabled ?? true, o.terms ?? true, o.robots_ok ?? true],
  );
  return r.rows[0];
}
