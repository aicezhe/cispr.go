import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { getMeetup, leaveMeetup } from "@/server/meetups";

export const POST = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  const id = uuid((await params).id);
  await leaveMeetup(me.id, id);
  return getMeetup(me.id, id);
});
