// npm run crosscheck -- [--city parma]   weekly: aggregators vs. venue-derived exhibitions -> admin candidates (never published)
import { arg, pool } from "./_events-env.mjs";
import { createClaudeLlm } from "../src/events/adapters/llm.ts";
import { runCrosscheck } from "../src/events/crosscheck.ts";

const db = pool();
try {
  for (const r of await runCrosscheck(db, { city: arg("city", "parma"), llm: createClaudeLlm() }))
    console.log(`${r.source}: ${r.status}${r.skipped ? ` (${r.skipped})` : ""} found=${r.found} known=${r.known} candidates=${r.candidates.join(" | ") || "none"}${r.error ? ` error=${r.error}` : ""}`);
} finally {
  await db.end();
}
