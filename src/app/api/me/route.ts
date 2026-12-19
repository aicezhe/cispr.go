import { PROFILE_COLUMNS, requireViewer, type ProfileRow } from "@/server/auth";
import { query } from "@/lib/db";
import { handle, readJson } from "@/server/http";
import { text } from "@/server/validate";
import type { Profile } from "@/lib/data";

const toProfile = (r: ProfileRow): Profile => ({
  id: r.id, username: r.username, firstName: r.first_name, photoUrl: r.photo_url, languageCode: r.language_code, bio: r.bio, canReceiveBotMessages: r.can_receive_bot_messages,
});

export const GET = handle(async (req) => toProfile(await requireViewer(req)));

// The only thing a user edits themselves is the short bio; the rest comes from Telegram.
export const PATCH = handle(async (req) => {
  const me = await requireViewer(req);
  const bio = text((await readJson(req)).bio, 300);
  const { rows } = await query<ProfileRow>(`UPDATE profiles SET bio = $2, updated_at = now() WHERE id = $1 RETURNING ${PROFILE_COLUMNS}`, [me.id, bio]);
  return toProfile(rows[0]);
});
