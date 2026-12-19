// npm run describe -- --city parma [--from YYYY-MM-DD] [--limit N] [--dry] [--live] [--ids a1b2c3d4,...] [--force]
// --model <id> overrides DESCRIPTION_MODEL for this run (to compare models on the same items).
// Default is a dry run (no model calls). --live makes the real calls (needs ANTHROPIC_API_KEY); --limit overrides DESCRIPTION_MAX_CALLS_PER_RUN.
import { arg, flag, pool } from "./_events-env.mjs";
import { formatBackfill, runBackfill } from "../src/events/backfill.ts";
import { findEventId } from "../src/events/describe.ts";

const db = pool();
try {
  const city = arg("city", "parma");
  if (!["parma", "milano", "bologna"].includes(city)) throw new Error(`unknown city: ${city}`);
  const live = flag("live") && !flag("dry");
  const limit = arg("limit") ? Number(arg("limit")) : undefined;
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 0)) throw new Error("--limit must be a whole number");
  const from = arg("from");
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("--from must be YYYY-MM-DD");
  let ids;
  if (arg("ids")) {
    ids = [];
    for (const ref of String(arg("ids")).split(",")) {
      const id = await findEventId(db, ref);
      if (!id) throw new Error(`event not found (or ambiguous prefix): ${ref}`);
      ids.push(id);
    }
  }
  if (flag("force") && !ids) console.log("note: --force only applies to ids chosen with --ids; ignored");
  const model = arg("model");
  if (model !== undefined && (typeof model !== "string" || !/^claude-[\w.-]+$/.test(model))) throw new Error("--model needs a model id, e.g. --model claude-haiku-5-5");
  const rep = await runBackfill(db, { city, from, model, limit, live, force: flag("force"), ids });
  console.log(formatBackfill(rep));
  if (!live) console.log("\nThis was a dry run. Add --live to make the calls.");
} finally {
  await db.end();
}
