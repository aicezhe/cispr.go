// Authentication: Telegram initData validation + our own signed session token (HS256 JWT).
// Uses only node:crypto, so there is no extra dependency.
import { createHmac, timingSafeEqual } from "node:crypto";
import { query } from "@/lib/db";
import { HttpError } from "./http";

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new HttpError(500, `Сервер не настроен: нет ${name}`);
  return v;
}

// ---- session token ----------------------------------------------------------

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (data: string) => createHmac("sha256", requireEnv("JWT_SECRET")).update(data).digest("base64url");

export function signToken(profileId: string, ttlSeconds = 7 * 24 * 3600): string {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify({ sub: profileId, exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  return `${head}.${body}.${sign(`${head}.${body}`)}`;
}

export function verifyToken(token: string): string | null {
  const [head, body, sig] = token.split(".");
  if (!head || !body || !sig) return null;
  const expected = Buffer.from(sign(`${head}.${body}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(body, "base64url").toString());
    return typeof sub === "string" && typeof exp === "number" && exp > Date.now() / 1000 ? sub : null;
  } catch {
    return null;
  }
}

// ---- Telegram initData ------------------------------------------------------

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
  if (!hash) throw new HttpError(401, "Нет подписи Telegram");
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
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new HttpError(401, "Подпись Telegram неверна");

  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSeconds) throw new HttpError(401, "Данные Telegram устарели, откройте приложение заново");

  try {
    const user = JSON.parse(params.get("user") ?? "");
    if (typeof user.id !== "number" || typeof user.first_name !== "string") throw new Error();
    return user;
  } catch {
    throw new HttpError(401, "В данных Telegram нет пользователя");
  }
}

// ---- profiles ---------------------------------------------------------------

export type ProfileRow = {
  id: string;
  username: string | null;
  first_name: string;
  photo_url: string | null;
  language_code: string | null;
  bio: string | null;
  can_receive_bot_messages: boolean;
};

export const PROFILE_COLUMNS = "id, username, first_name, photo_url, language_code, bio, can_receive_bot_messages";

export async function upsertProfile(u: TelegramUser): Promise<ProfileRow> {
  const { rows } = await query<ProfileRow>(
    `INSERT INTO profiles (telegram_id, username, first_name, photo_url, language_code, can_receive_bot_messages)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (telegram_id) DO UPDATE
       SET username = EXCLUDED.username, first_name = EXCLUDED.first_name,
           photo_url = EXCLUDED.photo_url, language_code = EXCLUDED.language_code, updated_at = now(),
           -- never switched off here (only a failed delivery does that); switched on only if the bot is not known to be blocked
           can_receive_bot_messages = profiles.can_receive_bot_messages
             OR (EXCLUDED.can_receive_bot_messages AND profiles.bot_unreachable_at IS NULL)
     RETURNING ${PROFILE_COLUMNS}`,
    [u.id, u.username ?? null, u.first_name, u.photo_url ?? null, u.language_code ?? null, u.allows_write_to_pm === true],
  );
  return rows[0];
}

// Reads "Authorization: Bearer <token>", checks it and that the profile still exists.
export async function requireViewer(req: Request): Promise<ProfileRow> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const id = token ? verifyToken(token) : null;
  if (!id) throw new HttpError(401, "Нужно войти");
  const { rows } = await query<ProfileRow>(`SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = $1`, [id]);
  if (!rows[0]) throw new HttpError(401, "Профиль не найден");
  return rows[0];
}

// Test login, only outside production (or when ALLOW_DEV_LOGIN=1). Real Telegram ids are positive and
// below ~10^10, so these reserved ids (900000001...) never collide with real users.
export const DEV_LOGIN_ENABLED = () => process.env.NODE_ENV !== "production" || process.env.ALLOW_DEV_LOGIN === "1";
export const DEV_USERS: TelegramUser[] = [
  { id: 900000001, first_name: "Аня", username: "anya_test", language_code: "ru" },
  { id: 900000002, first_name: "Марко", username: "marco_test", language_code: "it" },
  { id: 900000003, first_name: "Джулия", username: "giulia_test", language_code: "it" },
];
