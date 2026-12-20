// Telegram Mini App initData: HMAC check with the bot token + freshness of auth_date. Anything missing or wrong is a 403.
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../server/http.ts";

export type TelegramUser = {
  id: number;
  first_name: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
  allows_write_to_pm?: boolean; // the user let the bot write to them (part of the signed initData)
};

// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
// The client sends the raw query string `initData`; Telegram signed it with a key derived from the bot token.
export function validateInitData(initData: string, botToken: string, maxAgeSeconds = 24 * 3600): TelegramUser {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) throw new HttpError(403, "Нет подписи Telegram");
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  // Values pasted into dashboards often carry a trailing newline/space or quotes: strip them.
  const token = botToken.trim().replace(/^["']|["']$/g, "");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = Buffer.from(createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  const given = Buffer.from(hash);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new HttpError(403, "Подпись Telegram неверна");

  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSeconds) throw new HttpError(403, "Данные Telegram устарели, откройте приложение заново");

  try {
    const user = JSON.parse(params.get("user") ?? "");
    if (typeof user.id !== "number" || typeof user.first_name !== "string") throw new Error();
    return user;
  } catch {
    throw new HttpError(403, "В данных Telegram нет пользователя");
  }
}

