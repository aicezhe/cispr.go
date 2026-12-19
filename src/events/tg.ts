// Minimal Telegram Bot API client for the events code. Reads TELEGRAM_BOT_TOKEN lazily; TELEGRAM_API_BASE is a test hook.
import type { Env } from "./types.ts";
export type TgResult<T = unknown> = { ok: true; result: T } | { ok: false; code: number; description: string };

export async function tg<T = unknown>(method: string, body: Record<string, unknown>, env: Env = process.env, f: typeof fetch = fetch): Promise<TgResult<T>> {
  const token = (env.TELEGRAM_BOT_TOKEN ?? "").trim().replace(/^["']|["']$/g, "");
  if (!token) return { ok: false, code: 0, description: "TELEGRAM_BOT_TOKEN is not set" };
  const base = env.TELEGRAM_API_BASE || "https://api.telegram.org";
  try {
    const res = await f(`${base}/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const j = (await res.json()) as { ok: boolean; result?: T; error_code?: number; description?: string };
    return j.ok ? { ok: true, result: j.result as T } : { ok: false, code: j.error_code ?? res.status, description: j.description ?? "error" };
  } catch (e) {
    return { ok: false, code: 0, description: (e as Error).message.replace(token, "***") };
  }
}

export type Button = { text: string; url?: string; callback_data?: string };

export const sendMessage = (chatId: string | number, text: string, buttons?: Button[][], env?: Env, f?: typeof fetch) =>
  tg<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  }, env, f);

export async function sendAdmin(text: string, buttons?: Button[][], env: Env = process.env, f?: typeof fetch) {
  const id = env.ADMIN_TELEGRAM_ID;
  if (!id) return { ok: false as const, code: 0, description: "ADMIN_TELEGRAM_ID is not set" };
  return sendMessage(id, text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), buttons, env, f);
}

/** The same text without HTML: used when Telegram rejects the formatted version (the answer must never be lost). */
export const toPlain = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const plainButtons = (b?: Button[][]) => b?.map((r) => r.filter((x) => x.callback_data)).filter((r) => r.length);
export const sendPlain = (chatId: string | number, html: string, buttons?: Button[][], env?: Env, f?: typeof fetch) => {
  const pb = plainButtons(buttons);
  return tg<{ message_id: number }>("sendMessage", { chat_id: chatId, text: toPlain(html).slice(0, 4096), ...(pb?.length ? { reply_markup: { inline_keyboard: pb } } : {}) }, env, f);
};
export const editPlain = (chatId: string | number, messageId: number, html: string, env?: Env, f?: typeof fetch, buttons?: Button[][]) => {
  const pb = plainButtons(buttons);
  return tg("editMessageText", { chat_id: chatId, message_id: messageId, text: toPlain(html).slice(0, 4096), ...(pb?.length ? { reply_markup: { inline_keyboard: pb } } : {}) }, env, f);
};

export const answerCallback = (id: string, text?: string, env?: Env, f?: typeof fetch) => tg("answerCallbackQuery", { callback_query_id: id, text }, env, f);
export const editMessage = (chatId: string | number, messageId: number, text: string, env?: Env, f?: typeof fetch, buttons?: Button[][]) =>
  tg("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  }, env, f);
