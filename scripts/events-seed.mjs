import { readFileSync } from "node:fs";
import { flag, pool } from "./_events-env.mjs";
import { seedSources } from "../src/events/seed.ts";
import { seedVenues } from "../src/events/venues.ts";
import { seedClubs } from "../src/events/clubs.ts";
import { existsSync } from "node:fs";
import { seedAllCafes } from "../src/events/cafes.ts";
import { seedAllCinemas } from "../src/events/cinemas.ts";
import { seedAllWalks } from "../src/events/walks.ts";
import { seedAllBg } from "../src/events/boardgames.ts";
import { seedAllSports } from "../src/events/sports.ts";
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
    // grounded descriptions for what the seed brought in (only with ANTHROPIC_API_KEY; skip with --no-describe)
    const rep = await seedDescribeStep(db, { city, noDescribe: flag("no-describe") });
    if (rep) console.log("\n" + formatBackfill(rep));
    else console.log(flag("no-describe") ? "descriptions: skipped (--no-describe)" : "descriptions: skipped (no ANTHROPIC_API_KEY)");
    // grounded prices (only with ANTHROPIC_API_KEY; skip with --no-prices); hand-typed prices are never touched
    const prices = await seedPriceStep(db, { city, noPrices: flag("no-prices") });
    if (prices) console.log("\n" + formatPrices(prices));
    else console.log(flag("no-prices") ? "prices: skipped (--no-prices)" : "prices: skipped (no ANTHROPIC_API_KEY)");
  }
  // museums, galleries, palaces and theatres of the other cities
  for (const city of ["milano", "bologna"]) {
    const file = JSON.parse(readFileSync(new URL(`../data/venues_${city}.json`, import.meta.url), "utf8"));
    console.log(`venues ${city}:`, await seedVenues(db, file));
  }
  // cities with night clubs but no venue registry yet
  for (const city of ["milano", "bologna"]) {
    const c = await seedClubs(db, JSON.parse(readFileSync(new URL(`../data/clubs_${city}.json`, import.meta.url), "utf8")));
    console.log(`clubs ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.merged.length ? { merged: c.merged } : "", c.conflicts.length ? { conflicts: c.conflicts } : "");
  }
  const tot = await db.query("SELECT city, count(*)::int AS clubs FROM venues WHERE type = 'club' GROUP BY city ORDER BY city");
  for (const [city, c] of Object.entries(await seedAllCafes(db, new URL("../data/", import.meta.url).pathname))) {
    console.log(`cafes ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.skipped.length ? { skipped: c.skipped } : "");
  }
  const cafes = await db.query("SELECT city, count(*)::int AS n FROM venues WHERE type = 'cafe' GROUP BY city ORDER BY city");
  console.log("cafes per city:", Object.fromEntries(cafes.rows.map((r) => [r.city, r.n])));
  for (const [city, c] of Object.entries(await seedAllCinemas(db, new URL("../data/", import.meta.url).pathname))) {
    console.log(`cinemas ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.skipped.length ? { skipped: c.skipped } : "");
  }
  const cin = await db.query("SELECT city, count(*)::int AS n FROM venues WHERE type = 'cinema' GROUP BY city ORDER BY city");
  console.log("cinemas per city:", Object.fromEntries(cin.rows.map((r) => [r.city, r.n])));
  for (const [city, c] of Object.entries(await seedAllWalks(db, new URL("../data/", import.meta.url).pathname))) {
    console.log(`walks ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.skipped.length ? { skipped: c.skipped } : "");
  }
  const walks = await db.query("SELECT city, count(*) FILTER (WHERE kind_detail <> 'church')::int AS walks, count(*) FILTER (WHERE kind_detail = 'church')::int AS churches FROM venues WHERE type = 'walk' GROUP BY city ORDER BY city");
  console.log("walks per city:", Object.fromEntries(walks.rows.map((r) => [r.city, { walks: r.walks, churches: r.churches }])));
  for (const [city, c] of Object.entries(await seedAllBg(db, new URL("../data/", import.meta.url).pathname))) {
    console.log(`boardgames ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.skipped.length ? { skipped: c.skipped } : "");
  }
  const bgs = await db.query("SELECT city, count(*)::int AS n FROM venues WHERE type = 'boardgames' GROUP BY city ORDER BY city");
  for (const [city, c] of Object.entries(await seedAllSports(db, new URL("../data/", import.meta.url).pathname))) {
    console.log(`sports ${city}:`, { total: c.total, created: c.created, updated: c.updated, unchanged: c.unchanged }, c.skipped.length ? { skipped: c.skipped } : "");
  }
  const sports = await db.query("SELECT city, count(*)::int AS n FROM venues WHERE type = 'sport' GROUP BY city ORDER BY city");
  console.log("sports per city:", Object.fromEntries(sports.rows.map((r) => [r.city, r.n])));
  console.log("boardgames per city:", Object.fromEntries(bgs.rows.map((r) => [r.city, r.n])));
  console.log("clubs per city:", Object.fromEntries(tot.rows.map((r) => [r.city, r.clubs])));
} finally {
  await db.end();
}
