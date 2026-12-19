import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { declineInvitation } from "@/server/invitations";

export const POST = handle(async (req, { params }) => {
  await declineInvitation((await requireViewer(req)).id, uuid((await params).id));
  return { ok: true };
});
