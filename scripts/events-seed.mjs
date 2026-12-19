import { readFileSync } from "node:fs";
import { flag, pool } from "./_events-env.mjs";
import { seedSources } from "../src/events/seed.ts";
import { seedVenues } from "../src/events/venues.ts";
import { formatBackfill, seedDescribeStep } from "../src/events/backfill.ts";

const db = pool();
try {
  console.log("sources:", await seedSources(db));
  for (const city of ["parma"]) {
    const file = JSON.parse(readFileSync(new URL(`../data/venues_${city}.json`, import.meta.url), "utf8"));
    console.log(`venues ${city}:`, await seedVenues(db, file));
    // grounded descriptions for what the seed brought in (only with ANTHROPIC_API_KEY; skip with --no-describe)
    const rep = await seedDescribeStep(db, { city, noDescribe: flag("no-describe") });
    if (rep) console.log("\n" + formatBackfill(rep));
    else console.log(flag("no-describe") ? "descriptions: skipped (--no-describe)" : "descriptions: skipped (no ANTHROPIC_API_KEY)");
  }
} finally {
  await db.end();
}
