// npm run ingest -- --city parma --from 2026-12-19 --to 2027-01-31 --dry
import { arg, flag, pool } from "./_events-env.mjs";
import { runIngest, monitoringAlerts, exhibitionNotifier } from "../src/events/ingest.ts";
import { createClaudeLlm } from "../src/events/adapters/llm.ts";
import { sendAdmin } from "../src/events/tg.ts";
import { purgeUsageEvents } from "../src/analytics/usage.ts";

const db = pool();
try {
  const dry = flag("dry");
  const city = arg("city");
  const rep = await runIngest(db, { city, from: arg("from"), to: arg("to"), dry, llm: createClaudeLlm(), horizonEnd: process.env.INGEST_HORIZON_END, cadence: arg("cadence"), notify: exhibitionNotifier() });
  console.log(`${dry ? "DRY RUN" : "INGEST"} ${rep.window.from} .. ${rep.window.to}${rep.backfill ? " (backfill)" : ""}`);
  for (const s of rep.sources) {
    const head = `[${s.city}] ${s.source}: ${s.status}${s.skipped ? ` (skipped: ${s.skipped})` : ""}`;
    console.log(head + (s.status === "skipped" ? "" : ` fetched=${s.fetched} parsed=${s.parsed} inserted=${s.inserted} updated=${s.updated} rejected=${s.rejected}`));
    for (const n of s.notes) console.log("   note:", n);
    for (const r of s.reasons.slice(0, 5)) console.log("   rejected:", r);
    if (s.error) console.log("   error:", s.error);
  }
  if (rep.superseded) console.log(`superseded ranges: ${rep.superseded}`);
  const d = rep.descriptions;
  if (d) {
    for (const c of d.details) console.log(`   describe: ${c.result} model=${c.model} in=${c.input} out=${c.output} "${c.title}"${c.reason ? ` (${c.reason})` : ""}`);
    console.log(`descriptions: model=${d.model} calls=${d.calls} written=${d.written} rejected=${d.rejected} skipped=${d.skipped} errors=${d.errors}${d.capped ? " (call budget reached)" : ""} tokens in/out=${d.inputTokens}/${d.outputTokens} est. cost=$${d.costUsd.toFixed(4)} (estimate)`);
  }
  if (!dry && !city) {
    // daily housekeeping on the full scheduled run: usage log older than 180 days (docs/analytics.md); never fails the run
    const purged = await purgeUsageEvents(db);
    if (purged) console.log(`usage log: ${purged} row(s) older than 180 days removed`);
  }
  if (!dry) {
    const cities = city ? [city] : ["parma"];
    for (const c of cities) {
      const alerts = await monitoringAlerts(db, c, { minPerDay: Number(process.env.MIN_EVENTS_DAY ?? 2) });
      if (alerts.length) {
        console.log(`alerts [${c}]:`, alerts.join("; "));
        await sendAdmin(`⚠️ ${c}\n` + alerts.join("\n"));
      }
    }
  }
  if (rep.sources.some((s) => s.status === "failed")) process.exitCode = 1;
} finally {
  await db.end();
}
