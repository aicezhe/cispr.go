// The tiny slice of node-postgres the events code needs. Tests and scripts pass a real pg Pool.
export type Rows = { rows: any[]; rowCount: number | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Queryable = { query(text: string, params?: unknown[]): Promise<Rows> };
export type Db = Queryable & { connect(): Promise<Queryable & { release(): void }> };

export async function inTx<T>(db: Db, fn: (q: Queryable) => Promise<T>, rollback = false): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query(rollback ? "ROLLBACK" : "COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function getState<T>(q: Queryable, key: string): Promise<T | null> {
  const r = await q.query("SELECT value FROM app_state WHERE key = $1", [key]);
  return r.rows[0] ? (r.rows[0].value as T) : null;
}
export async function setState(q: Queryable, key: string, value: unknown): Promise<void> {
  await q.query(
    "INSERT INTO app_state (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    [key, JSON.stringify(value)],
  );
}
