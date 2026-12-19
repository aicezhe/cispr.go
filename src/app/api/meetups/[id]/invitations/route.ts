import { requireViewer } from "@/server/auth";
import { handle, readJson, uuid } from "@/server/http";
import { inviteProfile } from "@/server/invitations";

// Body: { profileId }. The bot messages that person; fails loudly if it cannot.
export const POST = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  await inviteProfile(me, uuid((await params).id), uuid((await readJson(req)).profileId, "id пользователя"));
  return { ok: true };
});
