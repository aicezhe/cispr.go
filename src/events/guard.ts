// Every Telegram update goes through here: a handler that throws must never leave the user with a spinner or silence.
//  - the callback is always answered (even when the handler forgot, or threw);
//  - the error is logged with the handler name and callback_data (secrets scrubbed), and a missing table/column is named;
//  - the user gets "Что-то пошло не так" with a [Назад] button (the message with the buttons is edited; a command gets a new message).
import type { Env } from "./types.ts";
import { answerCallback, editMessage, sendMessage } from "./tg.ts";

export const FAIL_TEXT = "Что-то пошло не так, попробуй ещё раз: /events";
export const FAIL_BUTTONS = [[{ text: "Назад", callback_data: "f:new" }]];

export const handlerNameOf = (data: string | undefined): string => {
  const d = data ?? "";
  if (d.startsWith("f:") || d.startsWith("q:")) return "flow";
  if (d.startsWith("sg:") || d.startsWith("my:")) return "suggest";
  if (d.startsWith("um:")) return "moderation";
  if (d.startsWith("ev:") || d.startsWith("src:")) return "admin";
  return "unknown-callback";
};

/** Removes anything that looks like a bot token or one of the configured secrets from a log line. */
export function scrub(text: string, env: Env): string {
  let t = text.replace(/\d{6,}:[A-Za-z0-9_-]{20,}/g, "[token]").replace(/postgres(?:ql)?:\/\/\S+/gi, "[db-url]");
  for (const k of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "ANTHROPIC_API_KEY", "DATABASE_URL", "JWT_SECRET"]) {
    const v = env[k];
    if (v && v.length >= 6) t = t.split(v).join("[secret]");
  }
  return t;
}

/** The database is behind the code: names the missing table or column so the log says which migration to apply. */
export function schemaProblem(e: unknown): string | null {
  const err = e as { code?: string; message?: string };
  if (err?.code === "42P01" || err?.code === "42703" || /(relation|column) "?[\w.]+"? does not exist/.test(err?.message ?? "")) {
    return `database schema is behind the code (${err.message}). Apply migrations: npm run db:migrate (0005-0008)`;
  }
  return null;
}

export function logFailure(kind: "callback" | "message", handler: string, data: string, e: unknown, env: Env): void {
  const why = schemaProblem(e) ?? (e as Error)?.message ?? String(e);
  console.error(scrub(`[bot] ${kind} handler=${handler} data=${JSON.stringify(data.slice(0, 80))} failed: ${why}`, env));
}

type Cb = { id: string; from: { id: number }; data?: string; message?: { chat: { id: number }; message_id: number } };
type Msg = { chat: { id: number; type?: string }; from?: { id: number }; text?: string };
type Ctx = { env: Env; f?: typeof fetch };

/** Runs `run` with a fetch that notices answerCallbackQuery, so the guard knows whether the callback was answered. */
export async function guardedCallback(cb: Cb, c: Ctx, run: (c2: Ctx) => Promise<void>): Promise<void> {
  const base = c.f ?? fetch;
  let acked = false;
  const f = ((url: string, init?: RequestInit) => {
    if (String(url).endsWith("/answerCallbackQuery")) acked = true;
    return base(url, init);
  }) as typeof fetch;
  const c2 = { ...c, f };
  try {
    await run(c2);
  } catch (e) {
    logFailure("callback", handlerNameOf(cb.data), cb.data ?? "", e, c.env);
    if (!acked) await answerCallback(cb.id, undefined, c.env, base).catch(() => {});
    try {
      if (cb.message) {
        const r = await editMessage(cb.message.chat.id, cb.message.message_id, FAIL_TEXT, c.env, base, FAIL_BUTTONS);
        if (!r.ok && !/not modified/i.test(r.description)) await sendMessage(cb.message.chat.id, FAIL_TEXT, FAIL_BUTTONS, c.env, base);
      } else await sendMessage(cb.from.id, FAIL_TEXT, FAIL_BUTTONS, c.env, base);
    } catch { /* Telegram itself is down: nothing more to do */ }
    return;
  }
  if (!acked) await answerCallback(cb.id, undefined, c.env, base).catch(() => {}); // a handler that returned without answering would leave the spinner
}

export async function guardedMessage(m: Msg, c: Ctx, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (e) {
    const text = (m.text ?? "").trim();
    const cmd = text.startsWith("/") ? text.split(/[\s@]/)[0] : "text";
    logFailure("message", cmd, text, e, c.env);
    // answer in private chats and to commands; never spam a group because of free text
    if ((m.chat.type ?? "private") === "private" || text.startsWith("/")) {
      try { await sendMessage(m.chat.id, FAIL_TEXT, FAIL_BUTTONS, c.env, c.f); } catch { /* ignore */ }
    }
  }
}
