import { requireViewer } from "@/server/auth";
import { handle, readJson, uuid } from "@/server/http";
import { getMeetup, joinMeetup } from "@/server/meetups";
import { invites } from "@/server/validate";

export const POST = handle(async (req, { params }) => {
  const me = await requireViewer(req);
  const id = uuid((await params).id);
  await joinMeetup(me.id, id, invites((await readJson(req)).invites));
  return getMeetup(me.id, id);
});
