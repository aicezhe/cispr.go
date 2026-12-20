// Channel gate for the Mini App API (see src/gate/gate.ts). Called after the identity is known: the Telegram initData signature was
// verified when the session was issued (/api/auth/telegram) and the session token is signed by us; every request re-checks the membership.
import { getDb } from "@/lib/db";
import { checkMember, gateConfig } from "../gate/gate.ts";
import { HttpError } from "./http";

export async function requireSubscribed(telegramId: number | string): Promise<void> {
  const cfg = gateConfig(process.env);
  if (!cfg) return;
  const id = Number(telegramId);
  if (!(id > 0)) return; // test logins (ALLOW_DEV_LOGIN) use negative ids, they are not Telegram accounts
  const v = await checkMember({ env: process.env, db: getDb() }, id);
  if (v === "no") throw new HttpError(403, "Подпишитесь на канал, чтобы пользоваться приложением", { code: "subscribe_required", url: cfg.url });
}
