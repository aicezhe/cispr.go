import { requireViewer } from "@/server/auth";
import { handle } from "@/server/http";
import { myMeetups } from "@/server/meetups";

export const GET = handle(async (req) => myMeetups((await requireViewer(req)).id));
