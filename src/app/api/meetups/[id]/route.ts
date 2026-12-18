import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { getMeetup } from "@/server/meetups";

export const GET = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  return getMeetup(me.id, uuid((await params).id));
});
