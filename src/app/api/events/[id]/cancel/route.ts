import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { cancelFromApp } from "@/server/userEvents";

export const POST = handle(async (req, { params }) => cancelFromApp(await requireViewer(req), uuid((await params).id)));
