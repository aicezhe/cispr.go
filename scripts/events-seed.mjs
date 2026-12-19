import { readFileSync } from "node:fs";
import { pool } from "./_events-env.mjs";
import { seedSources } from "../src/events/seed.ts";
import { seedVenues } from "../src/events/venues.ts";

const db = pool();
try {
  console.log("sources:", await seedSources(db));
  for (const city of ["parma"]) {
    const file = JSON.parse(readFileSync(new URL(`../data/venues_${city}.json`, import.meta.url), "utf8"));
    console.log(`venues ${city}:`, await seedVenues(db, file));
  }
} finally {
  await db.end();
}
