import { signToken, requireEnv, upsertProfile, validateInitData } from "@/server/auth";
import { handle, readJson, HttpError } from "@/server/http";

// The Mini App sends Telegram's signed initData; we verify it and return our own session token.
export const POST = handle(async (req) => {
  const { initData } = await readJson(req);
  if (typeof initData !== "string" || !initData) throw new HttpError(400, "Нет данных Telegram");
  const user = validateInitData(initData, requireEnv("TELEGRAM_BOT_TOKEN"));
  const profile = await upsertProfile(user);
  return { token: signToken(profile.id) };
});
