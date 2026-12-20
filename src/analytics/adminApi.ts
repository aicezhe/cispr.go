// GET /api/admin/stats, kept free of Next imports so it can be tested. Every refusal is the same 404.
import type { Queryable } from "../events/db.ts";
import { gateConfig } from "../gate/gate.ts";
import { validateInitData } from "../gate/initData.ts";
import { computeStats, parsePeriod } from "./stats.ts";

const notFound = () => new Response("Not found", { status: 404 });

export async function adminStatsResponse(req: Request, env: Record<string, string | undefined>, db: Queryable, now = new Date()): Promise<Response> {
  try {
    const admin = (env.ADMIN_TELEGRAM_ID ?? "").trim();
    const token = (env.TELEGRAM_BOT_TOKEN ?? "").trim();
    const initData = req.headers.get("x-telegram-init-data");
    if (!admin || !token || !initData) return notFound();
    const user = validateInitData(initData, token);
    if (String(user.id) !== admin) return notFound();
    const period = parsePeriod(new URL(req.url).searchParams.get("period"));
    if (!period) return Response.json({ error: "period: today, 7d, 30d or all" }, { status: 400 });
    return Response.json(await computeStats(db, period, now, { gate: gateConfig(env, now) !== null }), { headers: { "cache-control": "no-store" } });
  } catch {
    return notFound();
  }
}
