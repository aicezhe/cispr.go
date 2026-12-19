import { readFileSync } from "node:fs";
import { flag, pool } from "./_events-env.mjs";
import { seedSources } from "../src/events/seed.ts";
import { seedVenues } from "../src/events/venues.ts";
import { seedClubs } from "../src/events/clubs.ts";
import { existsSync } from "node:fs";
import { seedCafes } from "../src/events/cafes.ts";
import { formatBackfill, seedDescribeStep } from "../src/events/backfill.ts";
import { formatPrices, seedPriceStep } from "../src/events/priceBackfill.ts";

const db = pool();
try {
  console.log("sources:", await seedSources(db));
  for (const city of ["parma"]) {
    const file = JSON.parse(readFileSync(new URL(`../data/venues_${city}.json`, import.meta.url), "utf8"));
    console.log(`venues ${city}:`, await seedVenues(db, file));
    const clubsFile = new URL(`../data/clubs_${city}.json`, import.meta.url);
    if (existsSync(clubsFile)) {
      const c = await seedClubs(db, JSON.parse(readFileSync(clubsFile, "utf8")));
      console.log(`clubs ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.merged.length ? { merged: c.merged } : "", c.conflicts.length ? { conflicts: c.conflicts } : "");
    }
    const cafesFile = new URL(`../data/cafes_${city}.json`, import.meta.url);
    if (existsSync(cafesFile)) {
      const c = await seedCafes(db, JSON.parse(readFileSync(cafesFile, "utf8")));
      console.log(`cafes ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.skipped.length ? { skipped: c.skipped } : "");
    }
    // grounded descriptions for what the seed brought in (only with ANTHROPIC_API_KEY; skip with --no-describe)
    const rep = await seedDescribeStep(db, { city, noDescribe: flag("no-describe") });
    if (rep) console.log("\n" + formatBackfill(rep));
    else console.log(flag("no-describe") ? "descriptions: skipped (--no-describe)" : "descriptions: skipped (no ANTHROPIC_API_KEY)");
    // grounded prices (only with ANTHROPIC_API_KEY; skip with --no-prices); hand-typed prices are never touched
    const prices = await seedPriceStep(db, { city, noPrices: flag("no-prices") });
    if (prices) console.log("\n" + formatPrices(prices));
    else console.log(flag("no-prices") ? "prices: skipped (--no-prices)" : "prices: skipped (no ANTHROPIC_API_KEY)");
  }
  // cities with night clubs but no venue registry yet
  for (const city of ["milano", "bologna"]) {
    const c = await seedClubs(db, JSON.parse(readFileSync(new URL(`../data/clubs_${city}.json`, import.meta.url), "utf8")));
    console.log(`clubs ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.merged.length ? { merged: c.merged } : "", c.conflicts.length ? { conflicts: c.conflicts } : "");
  }
  const tot = await db.query("SELECT city, count(*)::int AS clubs FROM venues WHERE type = 'club' GROUP BY city ORDER BY city");
  const cafes = await db.query("SELECT city, count(*)::int AS n FROM venues WHERE type = 'cafe' GROUP BY city ORDER BY city");
  console.log("cafes per city:", Object.fromEntries(cafes.rows.map((r) => [r.city, r.n])));
  console.log("clubs per city:", Object.fromEntries(tot.rows.map((r) => [r.city, r.clubs])));
} finally {
  await db.end();
}
