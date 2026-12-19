import { requireViewer } from "@/server/auth";
import { handle, uuid } from "@/server/http";
import { inviteCandidates } from "@/server/invitations";

export const GET = handle(async (req, { params }) => inviteCandidates((await requireViewer(req)).id, uuid((await params).id)));
