// Mini App side of user-submitted events. The Telegram id always comes from the signed-in profile (set from validated initData
// at login), never from the request body.
import { getDb, query } from "@/lib/db";
import { cancelOwn, editOwn, myEvents, submitEvent, type SubmitResult } from "../events/userEvents";
import type { ProfileRow } from "./auth";
import { HttpError } from "./http";

async function telegramIdOf(p: ProfileRow): Promise<number> {
  const { rows } = await query<{ telegram_id: string }>("SELECT telegram_id FROM profiles WHERE id = $1", [p.id]);
  if (!rows[0]) throw new HttpError(401, "Профиль не найден");
  return Number(rows[0].telegram_id);
}

const STATUS: Record<string, number> = { invalid: 400, banned: 403, limit: 429, duplicate: 409, not_found: 404, not_editable: 409 };
function unwrap(r: SubmitResult) {
  if (!r.ok) throw new HttpError(STATUS[r.code] ?? 400, r.error);
  return { id: r.id, status: r.status };
}

export async function submitFromApp(p: ProfileRow, body: unknown) {
  return unwrap(await submitEvent(getDb(), await telegramIdOf(p), body, { env: process.env }));
}
export async function editFromApp(p: ProfileRow, id: string, body: unknown) {
  return unwrap(await editOwn(getDb(), id, await telegramIdOf(p), body, { env: process.env }));
}
export async function myEventsFromApp(p: ProfileRow) {
  return myEvents(getDb(), await telegramIdOf(p));
}
export async function cancelFromApp(p: ProfileRow, id: string) {
  const r = await cancelOwn(getDb(), id, await telegramIdOf(p));
  if (!r.ok) throw new HttpError(409, r.error);
  return { changed: r.changed };
}
