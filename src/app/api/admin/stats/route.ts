import { getDb } from "@/lib/db";
import { adminStatsResponse } from "../../../../analytics/adminApi.ts";

// Admin-only aggregate usage numbers (docs/analytics.md): signed initData of ADMIN_TELEGRAM_ID in the x-telegram-init-data header,
// everything else is an identical 404.
export const GET = (req: Request) => adminStatsResponse(req, process.env, getDb());
