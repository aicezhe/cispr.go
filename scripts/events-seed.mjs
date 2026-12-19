import { pool } from "./_events-env.mjs";
import { seedSources } from "../src/events/seed.ts";
const db = pool();
try {
  console.log(await seedSources(db));
} finally {
  await db.end();
}
