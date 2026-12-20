// The gate in front of the bot webhook (see gate.ts). handleUpdate calls gateBlocks first; true = the update is answered here and goes no further.
//  private chat: everything (command, text, button) needs the subscription; /start of a non-subscriber shows the gate message too.
//                «Я подписался» (gate:check) re-checks and edits that one message; when the subscription is found the normal /start screen follows.
//  group chat:   only commands and buttons are gated; one short line per user per chat per hour, never more.
// Digests and invitation messages do not pass through here (they are not updates).
import { answerCallback, editMessage, sendMessage, tg } from "../events/tg.ts";
import type { Queryable } from "../events/db.ts";
import type { Env } from "../events/types.ts";
import { logUsage } from "../analytics/usage.ts";
import { GATE_CHECK_DATA, NOT_FOUND_NOTE, SUBSCRIBE_TEXT, checkMember, gateButtons, gateConfig, mayNoticeInGroup } from "./gate.ts";

export type GateUpdate = {
  message?: { chat: { id: number; type?: string }; from?: { id: number; is_bot?: boolean }; text?: string };
  callback_query?: { id: string; from: { id: number; is_bot?: boolean }; data?: string; message?: { chat: { id: number }; message_id: number } };
};
type Ctx = { db: Queryable; env: Env; f?: typeof fetch; now?: Date };

export async function gateBlocks<U extends GateUpdate>(u: U, c: Ctx, resume: (u: GateUpdate) => Promise<void>): Promise<boolean> {
  const cfg = gateConfig(c.env, c.now);
  if (!cfg) return false;
  const deps = { env: c.env, f: c.f, db: c.db, now: c.now };

  const m = u.message;
  if (m) {
    if (!m.from || m.from.is_bot) return false;
    const priv = m.chat.id > 0 && (m.chat.type ?? "private") === "private";
    if (!priv && !(m.text ?? "").startsWith("/")) return false; // chatter in a group is not directed at the bot
    if ((await checkMember(deps, m.from.id)) !== "no") return false;
    await logUsage(c.db, m.from.id, "gate_blocked", { kind: "bot" });
    if (priv) await sendMessage(m.chat.id, SUBSCRIBE_TEXT, gateButtons(cfg), c.env, c.f);
    else if (await mayNoticeInGroup(deps, m.chat.id, m.from.id)) await sendMessage(m.chat.id, "Чтобы пользоваться ботом, подпишитесь на канал.", gateButtons(cfg, false), c.env, c.f);
    return true;
  }

  const cb = u.callback_query;
  if (!cb || cb.from.is_bot) return false;
  const chat = cb.message?.chat.id;
  const priv = chat !== undefined && chat > 0;

  if (cb.data === GATE_CHECK_DATA) {
    if ((await checkMember(deps, cb.from.id)) === "no") {
      await answerCallback(cb.id, undefined, c.env, c.f);
      if (cb.message) await editMessage(cb.message.chat.id, cb.message.message_id, SUBSCRIBE_TEXT + NOT_FOUND_NOTE, c.env, c.f, gateButtons(cfg));
      return true;
    }
    await logUsage(c.db, cb.from.id, "gate_passed", { kind: "bot" });
    await answerCallback(cb.id, "Спасибо!", c.env, c.f);
    if (cb.message) await editMessage(cb.message.chat.id, cb.message.message_id, "✅ Подписка найдена. Добро пожаловать!", c.env, c.f);
    if (priv) await resume({ message: { chat: { id: chat!, type: "private" }, from: cb.from, text: "/start" } });
    return true;
  }

  if ((await checkMember(deps, cb.from.id)) !== "no") return false;
  await logUsage(c.db, cb.from.id, "gate_blocked", { kind: "bot" });
  await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "Сначала подпишитесь на канал", show_alert: true }, c.env, c.f);
  if (priv) await sendMessage(chat!, SUBSCRIBE_TEXT, gateButtons(cfg), c.env, c.f);
  return true;
}
