import { signToken, requireEnv, upsertProfile, validateInitData } from "@/server/auth";
import { gateConfig } from "../../../../gate/gate.ts";
import { requireSubscribed } from "@/server/gate";
import { getDb } from "@/lib/db";
import { logUsage } from "../../../../analytics/usage.ts";
import { handle, readJson, HttpError } from "@/server/http";

// The Mini App sends Telegram's signed initData; we verify it and return our own session token.
export const POST = handle(async (req) => {
  const { initData } = await readJson(req);
  if (typeof initData !== "string" || !initData) throw new HttpError(403, "Нет данных Telegram");
  const user = validateInitData(initData, requireEnv("TELEGRAM_BOT_TOKEN"));
  try {
    await requireSubscribed(user.id); // no session (and no profile) for someone who is not in the channel
  } catch (e) {
    await logUsage(getDb(), user.id, "gate_blocked", { kind: "app" });
    throw e;
  }
  if (gateConfig(process.env) && user.id > 0) await logUsage(getDb(), user.id, "gate_passed", { kind: "app" });
  const profile = await upsertProfile(user);
  await logUsage(getDb(), user.id, "mini_app_open"); // one per session start, not per request
  return { token: signToken(profile.id) };
});
