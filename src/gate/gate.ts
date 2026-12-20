// Channel gate: the bot and the Mini App work only for people subscribed to GATE_CHANNEL.
// Off when GATE_CHANNEL is empty. ADMIN_TELEGRAM_ID is exempt. Shared by the bot webhook and the Mini App API.
//   membership: getChatMember(GATE_CHANNEL, user). member / administrator / creator / restricted with is_member -> in.
//               left / kicked / "user not found" -> out.
//   any other failure (the bot is not an admin of the channel, network, rate limit) FAILS OPEN and tells the admin once an hour.
//   a positive answer is cached for 10 minutes, a negative one never ("Я подписался" works at once).
import { getState, setState, type Queryable } from "../events/db.ts";
import { sendMessage, tg, type Button } from "../events/tg.ts";
import type { Env } from "../events/types.ts";

export const GATE_CHECK_DATA = "gate:check"; // callback of «Я подписался»
export const CACHE_MS = 10 * 60_000;
export const ADMIN_NOTICE_MS = 60 * 60_000;
export const GROUP_NOTICE_MS = 60 * 60_000;

export type GateConfig = { channel: string; url: string };
export type Verdict = "ok" | "no" | "open"; // open = the check itself failed, the user is let through

/** null = the gate is off: no GATE_CHANNEL, or GATE_START_AT (ISO date-time, e.g. 2027-01-10T00:00:00+01:00) is still in the future.
 *  A GATE_START_AT that is not a date counts as «off» (a typo must never lock people out) and is reported on the console. */
export function gateConfig(env: Env, now: Date = new Date()): GateConfig | null {
  const raw = (env.GATE_CHANNEL ?? "").trim();
  if (!raw) return null;
  const startRaw = (env.GATE_START_AT ?? "").trim();
  if (startRaw) {
    const start = Date.parse(startRaw);
    if (Number.isNaN(start)) {
      console.warn("GATE_START_AT is not a valid date-time, the gate stays off:", startRaw);
      return null;
    }
    if (now.getTime() < start) return null;
  }
  const channel = /^-?\d+$/.test(raw) || raw.startsWith("@") ? raw : `@${raw}`;
  const named = channel.startsWith("@") ? channel.slice(1) : "";
  const url = (env.GATE_CHANNEL_URL ?? "").trim() || (named ? `https://t.me/${named}` : "");
  return { channel, url };
}

const isAdminId = (env: Env, id: number) => !!env.ADMIN_TELEGRAM_ID && String(id) === String(env.ADMIN_TELEGRAM_ID).trim();

// Positive answers only. Memory is per server instance, which is enough to keep the Telegram calls low.
const positive = new Map<number, number>();
const memState = new Map<string, number>(); // used when there is no database (and by tests)
export function resetGateCache(): void {
  positive.clear();
  memState.clear();
}

export function statusAllows(m: { status?: string; is_member?: boolean } | undefined): boolean {
  if (!m) return false;
  if (m.status === "member" || m.status === "administrator" || m.status === "creator") return true;
  return m.status === "restricted" && m.is_member === true;
}

type Deps = { env: Env; f?: typeof fetch; db?: Queryable | null; now?: Date };
const nowMs = (d: Deps) => (d.now ?? new Date()).getTime();

/** «Once per window» for a key: true when the caller may go ahead (and the moment is recorded). */
async function once(d: Deps, key: string, windowMs: number): Promise<boolean> {
  const t = nowMs(d);
  let last: number | null = memState.get(key) ?? null;
  if (d.db) {
    try { last = (await getState<{ at: number }>(d.db, key))?.at ?? last; } catch { /* the table is missing in some setups: memory only */ }
  }
  if (last !== null && t - last < windowMs) return false;
  memState.set(key, t);
  if (d.db) { try { await setState(d.db, key, { at: t }); } catch { /* ignore */ } }
  return true;
}

async function tellAdmin(d: Deps, error: string): Promise<void> {
  if (!d.env.ADMIN_TELEGRAM_ID) return;
  if (!(await once(d, "gate:admin-notice", ADMIN_NOTICE_MS))) return;
  const text = `⚠️ Проверка подписки на канал не сработала, пользователей пускаю без проверки.\nОшибка: ${error.replace(/[<>&]/g, "").slice(0, 300)}\nНужно: бот должен быть администратором канала ${d.env.GATE_CHANNEL}.`;
  await sendMessage(d.env.ADMIN_TELEGRAM_ID, text, undefined, d.env, d.f);
}

/** Is this Telegram user allowed in? Never throws. */
export async function checkMember(d: Deps, userId: number): Promise<Verdict> {
  const cfg = gateConfig(d.env, d.now);
  if (!cfg) return "ok";
  if (isAdminId(d.env, userId)) return "ok";
  const t = nowMs(d);
  const until = positive.get(userId);
  if (until && until > t) return "ok";
  const r = await tg<{ status?: string; is_member?: boolean }>("getChatMember", { chat_id: cfg.channel, user_id: userId }, d.env, d.f);
  if (r.ok) {
    if (statusAllows(r.result)) {
      positive.set(userId, t + CACHE_MS);
      return "ok";
    }
    positive.delete(userId);
    return "no"; // left, kicked, restricted without membership
  }
  if (/user not found/i.test(r.description)) {
    positive.delete(userId);
    return "no";
  }
  await tellAdmin(d, `${r.code} ${r.description}`);
  return "open"; // never lock everyone out
}

export const SUBSCRIBE_TEXT = "Чтобы пользоваться ботом и приложением, подпишитесь на наш канал. Потом нажмите «Я подписался».";
export const NOT_FOUND_NOTE = "\n\nПодписка не найдена. Подпишитесь и нажмите ещё раз.";
export const SUBSCRIBE_LABEL = "📣 Подписаться";
export const CHECK_LABEL = "✅ Я подписался";

export function gateButtons(cfg: GateConfig, withCheck = true): Button[][] {
  const row: Button[] = [];
  if (cfg.url) row.push({ text: SUBSCRIBE_LABEL, url: cfg.url });
  if (withCheck) row.push({ text: CHECK_LABEL, callback_data: GATE_CHECK_DATA });
  return row.length ? [row] : [];
}

/** In a group the same notice is sent at most once per user per chat per hour. */
export async function mayNoticeInGroup(d: Deps, chatId: number, userId: number): Promise<boolean> {
  return once(d, `gate:grp:${chatId}:${userId}`, GROUP_NOTICE_MS);
}
