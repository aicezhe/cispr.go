import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { shareInfo } from "@/server/invitations";

// Everything the client needs to open Telegram's share dialog (link, text, share URL, optional prepared message).
export const POST = handle(async (req, { params }) => shareInfo(await requireViewer(req), uuid((await params).id)));
