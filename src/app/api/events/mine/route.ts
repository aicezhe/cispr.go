import { requireViewer } from "@/server/auth";
import { handle } from "@/server/http";
import { myEventsFromApp } from "@/server/userEvents";

export const GET = handle(async (req) => myEventsFromApp(await requireViewer(req)));
