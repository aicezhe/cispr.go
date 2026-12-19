import { requireViewer } from "@/server/auth";
import { handle, readJson, uuid } from "@/server/http";
import { editFromApp } from "@/server/userEvents";

// Edit my own event (an approved one goes back to review unless I am a trusted author).
export const PATCH = handle(async (req, { params }) => editFromApp(await requireViewer(req), uuid((await params).id), await readJson(req)));
