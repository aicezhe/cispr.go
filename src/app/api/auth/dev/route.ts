import { DEV_LOGIN_ENABLED, DEV_USERS, signToken, upsertProfile } from "@/server/auth";
import { handle, readJson, HttpError } from "@/server/http";

// Test login for working in a normal browser. Disabled in production unless ALLOW_DEV_LOGIN=1.
export const POST = handle(async (req) => {
  if (!DEV_LOGIN_ENABLED()) throw new HttpError(403, "Откройте приложение в Telegram");
  const { user } = await readJson(req);
  const u = DEV_USERS[typeof user === "number" ? user : 0] ?? DEV_USERS[0];
  const profile = await upsertProfile(u);
  return { token: signToken(profile.id) };
});
