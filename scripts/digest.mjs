// npm run digest -- --city parma --mode preview|publish [--date YYYY-MM-DD]
import { arg, pool } from "./_events-env.mjs";
import { runDigest } from "../src/events/digest.ts";
import { romeLocal } from "../src/events/time.ts";

const db = pool();
try {
  const mode = arg("mode", "preview");
  const date = arg("date");
  const now = date ? romeLocal(...date.split("-").map(Number), 12, 0) : new Date();
  const out = await runDigest(db, arg("city", "parma"), { mode, now });
  console.log(`${out.city}: ${out.status}${out.reason ? ` (${out.reason})` : ""}, ${out.count} events`);
  if (arg("print") || flag_print()) console.log(out.messages.join("\n---\n"));
} finally {
  await db.end();
}
function flag_print() { return process.argv.includes("--print"); }
