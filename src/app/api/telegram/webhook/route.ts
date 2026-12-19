import { timingSafeEqual } from "node:crypto";
import { handleUpdate } from "../../../../events/admin.ts";
import { getDb } from "@/lib/db";

// Telegram calls this with the secret_token we registered via `npm run tg:webhook`.
export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(secret);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return new Response("forbidden", { status: 403 });
  try {
    await handleUpdate(await req.json(), { db: getDb(), env: process.env });
  } catch (e) {
    console.error("telegram webhook:", (e as Error).message); // never reply 5xx: Telegram would retry the same update forever
  }
  return Response.json({ ok: true });
}
