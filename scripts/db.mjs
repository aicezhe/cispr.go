// Tiny migration runner. Usage (env is loaded from .env.local by the npm scripts):
//   npm run db:check      connection test + list of tables (read-only)
//   npm run db:migrate    apply every db/migrations/*.up.sql that is not applied yet
//   npm run db:rollback   undo the most recently applied migration (runs its .down.sql)
// Node 24 can import the .ts file directly, so the connection logic lives in one place.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DB_SCHEMA, createPool } from "../src/lib/db.ts";

const DIR = join(import.meta.dirname, "..", "db", "migrations");
const cmd = process.argv[2];
const pool = createPool();
const SCHEMA = DB_SCHEMA;

// Create the schema (if missing) and make sure we really are inside it before touching anything,
// so a migration can never land in "public" by accident.
async function enterSchema() {
  await pool.query(`CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`);
  const { rows } = await pool.query("SHOW search_path");
  if (rows[0].search_path.replace(/"/g, "") !== SCHEMA) throw new Error(`search_path is ${rows[0].search_path}, expected ${SCHEMA}`);
}

async function ensureTable() {
  await enterSchema();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
}
const applied = async () => (await pool.query("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name);

try {
  if (cmd === "check") {
    const { rows } = await pool.query("SELECT current_database() AS db, current_user AS usr, version() AS v");
    console.log(`connected: db=${rows[0].db} user=${rows[0].usr}\n${rows[0].v.split(",")[0]}`);
    for (const schema of ["public", SCHEMA]) {
      const t = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1", [schema]);
      console.log(`${schema} tables (${t.rows.length}): ${t.rows.map((r) => r.table_name).join(", ") || "(none)"}`);
    }
  } else if (cmd === "migrate") {
    await ensureTable();
    const done = new Set(await applied());
    const files = readdirSync(DIR).filter((f) => f.endsWith(".up.sql")).sort();
    const todo = files.filter((f) => !done.has(f.replace(".up.sql", "")));
    if (!todo.length) console.log("nothing to apply");
    for (const f of todo) {
      const name = f.replace(".up.sql", "");
      await pool.query(readFileSync(join(DIR, f), "utf8")); // the file wraps itself in BEGIN/COMMIT
      await pool.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      console.log("applied", name);
    }
  } else if (cmd === "rollback") {
    await ensureTable();
    const last = (await applied()).at(-1);
    if (!last) console.log("nothing to roll back");
    else {
      await pool.query(readFileSync(join(DIR, `${last}.down.sql`), "utf8"));
      await pool.query("DELETE FROM schema_migrations WHERE name = $1", [last]);
      console.log("rolled back", last);
    }
  } else {
    console.log("usage: node scripts/db.mjs check | migrate | rollback");
    process.exitCode = 1;
  }
} catch (e) {
  console.error("db error:", e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
