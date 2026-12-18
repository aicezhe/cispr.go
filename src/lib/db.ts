// Server-side only: import this from route handlers / server actions, never from a "use client" file.
// It reads DATABASE_URL from .env.local (Next.js loads that file automatically).
import { Pool, type PoolConfig, type QueryResultRow } from "pg";

// All app tables live in their own schema, so they never mix with other apps' tables in "public".
// Override with DB_SCHEMA in .env.local if needed.
export const DB_SCHEMA = process.env.DB_SCHEMA ?? "go";
if (!/^[a-z_][a-z0-9_]*$/i.test(DB_SCHEMA)) throw new Error(`Invalid DB_SCHEMA "${DB_SCHEMA}"`);

export function poolConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const raw = env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.");

  // URLs written for Python/SQLAlchemy look like "postgresql+asyncpg://...".
  // node-postgres only understands "postgresql://", so drop the "+driver" part.
  const connectionString = raw.replace(/^(postgres(?:ql)?)\+\w+:/, "$1:");

  const host = new URL(connectionString).hostname;
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(host);

  return {
    connectionString,
    // Hosted Postgres (Supabase) requires TLS. Its pooler certificate is not in Node's trust store,
    // so we encrypt but skip chain verification. Local databases stay unencrypted.
    ssl: isLocal ? false : { rejectUnauthorized: false },
    // Point every connection at our schema, so plain table names ("meetups") resolve there.
    options: `-c search_path=${DB_SCHEMA}`,
    max: 5, // small pool: serverless/pooler connections are limited
  };
}

// In `next dev` modules are reloaded on every edit; keeping the pool on globalThis
// stops a new pool (and new connections) from being created each time.
const g = globalThis as unknown as { __pgPool?: Pool };

// Created lazily, so `next build` works even without the env file.
export function getDb(): Pool {
  return (g.__pgPool ??= createPool());
}

export function createPool(): Pool {
  return new Pool(poolConfig());
}

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
  return getDb().query<T>(text, params);
}
