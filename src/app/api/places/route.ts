import { requireViewer } from "@/server/auth";
import { handle } from "@/server/http";
import { listPlaces } from "@/server/meetups";
import { activity } from "@/server/validate";

export const GET = handle(async (req) => {
  await requireViewer(req);
  return listPlaces(activity(new URL(req.url).searchParams.get("type")));
});
