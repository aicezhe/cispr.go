import { signToken, requireEnv, upsertProfile, validateInitData } from "@/server/auth";
import { requireSubscribed } from "@/server/gate";
import { handle, readJson, HttpError } from "@/server/http";

// The Mini App sends Telegram's signed initData; we verify it and return our own session token.
export const POST = handle(async (req) => {
  const { initData } = await readJson(req);
  if (typeof initData !== "string" || !initData) throw new HttpError(403, "Нет данных Telegram");
  const user = validateInitData(initData, requireEnv("TELEGRAM_BOT_TOKEN"));
  await requireSubscribed(user.id); // no session (and no profile) for someone who is not in the channel
  const profile = await upsertProfile(user);
  return { token: signToken(profile.id) };
});
