// Calls to the Telegram Bot API. The bot token never leaves the server.
// TELEGRAM_API_BASE exists only so tests can point this at a fake server.
import { requireEnv } from "./auth";

export type BotResult<T> = { ok: true; result: T } | { ok: false; code: number; description: string };

async function call<T>(method: string, body: unknown): Promise<BotResult<T>> {
  const base = process.env.TELEGRAM_API_BASE || "https://api.telegram.org";
  const token = requireEnv("TELEGRAM_BOT_TOKEN").trim().replace(/^["']|["']$/g, "");
  try {
    const res = await fetch(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; error_code?: number; description?: string } | null;
    if (j?.ok) return { ok: true, result: j.result as T };
    return { ok: false, code: j?.error_code ?? res.status, description: j?.description ?? "unknown error" };
  } catch {
    return { ok: false, code: 0, description: "network error" }; // timeout / DNS: says nothing about the user
  }
}

// Can we conclude that this person cannot be messaged by the bot (as opposed to a temporary failure)?
// 403: the user blocked the bot, or never allowed it to write first. 400 "chat not found": no such private chat.
// The exact description texts are not guaranteed by the docs, so the HTTP code decides.
export const isUnreachable = (r: { code: number; description: string }) => r.code === 403 || (r.code === 400 && /chat not found|user_id_invalid|peer_id_invalid/i.test(r.description));

// A plain text message, no button.
export function sendText(chatId: number, text: string) {
  return call<{ message_id: number }>("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
}

export function sendInvite(chatId: number, text: string, link: string) {
  return call<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: "Открыть встречу", url: link }]] },
  });
}

// A rich card the user can send from the Mini App with WebApp.shareMessage (Bot API 8.0).
export function savePreparedInvite(userId: number, text: string, link: string, title: string) {
  return call<{ id: string; expiration_date: number }>("savePreparedInlineMessage", {
    user_id: userId,
    result: {
      type: "article",
      id: "invite",
      title,
      input_message_content: { message_text: text },
      reply_markup: { inline_keyboard: [[{ text: "Открыть встречу", url: link }]] },
    },
    allow_user_chats: true,
    allow_group_chats: true,
    allow_bot_chats: false,
    allow_channel_chats: false,
  });
}
