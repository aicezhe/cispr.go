import { requireViewer } from "@/server/auth";
import { handle, readJson } from "@/server/http";
import { submitFromApp } from "@/server/userEvents";

export const POST = handle(async (req) => submitFromApp(await requireViewer(req), await readJson(req)));
