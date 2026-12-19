// npm run discovery -- [--city parma] [--force]. Runs only if 10 days passed since the last run (or --force).
import { arg, flag, pool } from "./_events-env.mjs";
import { discoveryDue, runDiscovery } from "../src/events/discovery.ts";

const db = pool();
try {
  if (!flag("force") && !(await discoveryDue(db, new Date()))) console.log("discovery: not due yet (runs every 10 days)");
  else {
    const rep = await runDiscovery(db, { city: arg("city", "parma") });
    console.log(`discovery ${rep.city}: found=${rep.found} verified=${rep.verified} new candidates=${rep.candidates.map((c) => c.domain).join(", ") || "none"}`);
    if (process.env.LLM_SEARCH_ENABLED !== "true") console.log("(LLM_SEARCH_ENABLED is not true: web search skipped)");
  }
} finally {
  await db.end();
}
