// npm run tg:webhook -- https://your-app.vercel.app   (registers /api/telegram/webhook with TELEGRAM_WEBHOOK_SECRET)
import { tg } from "../src/events/tg.ts";
const base = process.argv[2];
if (!base || !process.env.TELEGRAM_WEBHOOK_SECRET) {
  console.error("usage: npm run tg:webhook -- https://<host>   (TELEGRAM_WEBHOOK_SECRET must be set)");
  process.exit(1);
}
const r = await tg("setWebhook", { url: `${base.replace(/\/$/, "")}/api/telegram/webhook`, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"] });
console.log(r.ok ? "webhook set" : `failed: ${r.description}`);
