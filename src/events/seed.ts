// Idempotent seed: sources (never touches enabled / terms_checked_at of an existing row) and the manual exhibitions.
import type { Queryable } from "./db.ts";
import { fingerprint } from "./text.ts";
import { endOfRomeDay, parseDay, startOfRomeDay } from "./time.ts";
import { EXHIBITIONS_SINCE, MANUAL_EXHIBITIONS, MANUAL_SOURCE_NAME, SEED_SOURCES } from "./sources.ts";

export async function seedSources(q: Queryable): Promise<{ sources: number; exhibitions: number }> {
  for (const s of SEED_SOURCES) {
    // On conflict only documentation fields are refreshed: a human's enabled / terms_checked_at / status choices stay.
    await q.query(
      `INSERT INTO event_sources (city, name, base_url, domain, kind, fetch_method, fetch_config, trust_rank, status, enabled, robots_ok, notes, added_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,false,$10,$11,'seed')
       ON CONFLICT (city, name) DO UPDATE SET fetch_config = EXCLUDED.fetch_config, notes = EXCLUDED.notes, kind = EXCLUDED.kind, fetch_method = EXCLUDED.fetch_method`,
      [s.city, s.name, s.base_url, s.domain, s.kind, s.fetch_method, JSON.stringify(s.fetch_config), s.trust_rank, s.status, s.robots_ok, s.notes],
    );
  }
  // The pseudo-source for hand-entered events: rank 0 beats everything, never fetched.
  for (const city of ["parma", "milano", "bologna"]) {
    await q.query(
      `INSERT INTO event_sources (city, name, kind, fetch_method, trust_rank, status, enabled, added_by, notes)
       VALUES ($1,$2,'manual','manual',0,'active',true,'manual','Events typed in by the admin (bot /addevent). Not fetched.') ON CONFLICT (city, name) DO NOTHING`,
      [city, MANUAL_SOURCE_NAME],
    );
  }
  const src = (await q.query("SELECT id FROM event_sources WHERE city = 'parma' AND name = $1", [MANUAL_SOURCE_NAME])).rows[0].id;
  let n = 0;
  for (const x of MANUAL_EXHIBITIONS) {
    const start = startOfRomeDay(parseDay(EXHIBITIONS_SINCE));
    const end = endOfRomeDay(parseDay(x.until));
    const fp = fingerprint(x.title, x.place, start);
    const r = await q.query(
      `INSERT INTO events (city, title, start_at, end_at, all_day, place_name, address, category, price_type, fingerprint, primary_source_id)
       VALUES ('parma',$1,$2,$3,true,$4,$5,'exhibition','unknown',$6,$7) ON CONFLICT (fingerprint) DO NOTHING RETURNING id`,
      [x.title, start, end, x.place, x.address, fp, src],
    );
    if (r.rows[0]) {
      n++;
      await q.query("INSERT INTO event_source_links (event_id, source_id, source_url) VALUES ($1,$2,'manual') ON CONFLICT DO NOTHING", [r.rows[0].id, src]);
    }
  }
  return { sources: SEED_SOURCES.length, exhibitions: n };
}
