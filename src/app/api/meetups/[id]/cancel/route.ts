import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { notifyCancelled } from "@/server/invitations";
import { cancelMeetup, getMeetup } from "@/server/meetups";

// Organizer only. The other participants get a bot message (best effort).
export const POST = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  const id = uuid((await params).id);
  const { telegramIds } = await cancelMeetup(me.id, id);
  const m = await getMeetup(me.id, id);
  await notifyCancelled(m, telegramIds);
  return m;
});
