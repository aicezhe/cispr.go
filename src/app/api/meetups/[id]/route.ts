import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { notifyDeleted } from "@/server/invitations";
import { deleteMeetup, getMeetup } from "@/server/meetups";

export const GET = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  return getMeetup(me.id, uuid((await params).id));
});

// Organizer only: removes the meetup for good. Participants of a meetup that was still ahead get a bot message (best effort).
export const DELETE = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  const id = uuid((await params).id);
  const m = await getMeetup(me.id, id); // for the message text, and a 404 for an unknown id
  const { telegramIds } = await deleteMeetup(me.id, id);
  await notifyDeleted(m, telegramIds);
  return { ok: true };
});
