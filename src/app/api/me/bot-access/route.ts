import { requireViewer } from "@/server/auth";
import { query } from "@/lib/db";
import { handle, readJson } from "@/server/http";

// The client reports the answer to Telegram.WebApp.requestWriteAccess(). "granted: true" clears an earlier
// "unreachable" mark (the user must have unblocked the bot to grant it again). "false" just records the refusal.
export const POST = handle(async (req) => {
  const me = await requireViewer(req);
  const granted = (await readJson(req)).granted === true;
  await query(
    `UPDATE profiles SET can_receive_bot_messages = $2, bot_unreachable_at = CASE WHEN $2 THEN NULL ELSE bot_unreachable_at END WHERE id = $1`,
    [me.id, granted],
  );
  return { canReceiveBotMessages: granted };
});
