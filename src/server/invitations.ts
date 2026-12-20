// Inviting people to a meetup. Two paths:
//  1. share: the app opens Telegram's share dialog with a deep link; the user picks any chat themselves.
//     The bot never needs to message anybody.
//  2. bot message: for people who already use the app AND allowed the bot to write to them, the bot sends
//     them the invitation directly. A pending invitation does not hold a seat.
import { getDb, query } from "@/lib/db";
import { logUsageForProfile } from "../analytics/usage.ts";
import { activityLabel, formatWhen, isUpcoming, meetupTitle, seatsFree, type Meetup, type Person } from "@/lib/data";
import { invitationText } from "@/lib/meetupText";
import { requireEnv } from "./auth";
import { isUnreachable, savePreparedInvite, sendInvite, sendText } from "./bot";
import { HttpError } from "./http";
import { getMeetup } from "./meetups";

// https://t.me/<bot>/<app>?startapp=meetup_<id>  (falls back to the bot's main Mini App link without APP_SHORT_NAME)
export function inviteLink(meetupId: string): string {
  const bot = requireEnv("BOT_USERNAME").replace(/^@/, "").trim();
  const app = process.env.APP_SHORT_NAME?.trim();
  return `https://t.me/${bot}${app ? `/${app}` : ""}?startapp=meetup_${meetupId}`;
}

export function inviteText(m: Meetup, inviterName: string): string {
  return invitationText({ inviterName, title: m.title, type: m.activityType, typeLabel: activityLabel(m.activityType), place: m.place.name, when: formatWhen(m.scheduledAt) });
}

// The viewer may invite only to a meetup they are part of, that is still going to happen and has room.
async function inviteableMeetup(viewerId: string, meetupId: string): Promise<Meetup> {
  const m = await getMeetup(viewerId, meetupId);
  if (!m.joined && !m.isCreator) throw new HttpError(403, "Приглашать могут только участники встречи");
  if (m.status === "cancelled") throw new HttpError(409, "Встреча отменена");
  if (!isUpcoming(m)) throw new HttpError(409, "Встреча уже прошла");
  if (seatsFree(m) < 1) throw new HttpError(409, "Мест уже нет, приглашать некого");
  return m;
}

export type ShareInfo = { link: string; text: string; shareUrl: string; preparedId: string | null };

export async function shareInfo(viewer: { id: string; first_name: string }, meetupId: string): Promise<ShareInfo> {
  const m = await inviteableMeetup(viewer.id, meetupId);
  const link = inviteLink(meetupId);
  const text = inviteText(m, viewer.first_name);
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;

  // Optional upgrade: a prepared message = rich card with an "Открыть встречу" button (WebApp.shareMessage).
  // Any failure here just means the client falls back to the plain share URL.
  let preparedId: string | null = null;
  const { rows } = await query<{ telegram_id: string }>("SELECT telegram_id FROM profiles WHERE id = $1", [viewer.id]);
  const prepared = await savePreparedInvite(Number(rows[0].telegram_id), text, link, meetupTitle(m));
  if (prepared.ok) preparedId = prepared.result.id;
  else console.warn("savePreparedInlineMessage failed:", prepared.code, prepared.description);
  return { link, text, shareUrl, preparedId };
}

export type Candidate = Person & { reachable: boolean };

// People I have already shared a meetup with, who are not in this meetup and not already invited to it.
export async function inviteCandidates(viewerId: string, meetupId: string): Promise<Candidate[]> {
  await inviteableMeetup(viewerId, meetupId);
  const { rows } = await query<{ id: string; first_name: string; username: string | null; photo_url: string | null; reachable: boolean }>(
    `SELECT p.id, p.first_name, p.username, p.photo_url, p.can_receive_bot_messages AS reachable
       FROM profiles p
       JOIN meetup_participants other ON other.profile_id = p.id AND other.status = 'joined'
       JOIN meetup_participants mine  ON mine.meetup_id = other.meetup_id AND mine.profile_id = $1 AND mine.status = 'joined'
      WHERE p.id <> $1
        AND NOT EXISTS (SELECT 1 FROM meetup_participants x WHERE x.meetup_id = $2 AND x.profile_id = p.id AND x.status = 'joined')
        AND NOT EXISTS (SELECT 1 FROM meetup_invitations i WHERE i.meetup_id = $2 AND i.invitee_id = p.id AND i.status = 'pending')
      GROUP BY p.id
      ORDER BY max(other.joined_at) DESC LIMIT 20`,
    [viewerId, meetupId],
  );
  return rows.map((r) => ({ id: r.id, firstName: r.first_name, username: r.username, photoUrl: r.photo_url, reachable: r.reachable }));
}

// Invite an existing profile through the bot. Never fails silently: the inviter always learns what happened.
export async function inviteProfile(viewer: { id: string; first_name: string }, meetupId: string, inviteeId: string): Promise<void> {
  const m = await inviteableMeetup(viewer.id, meetupId);
  if (inviteeId === viewer.id) throw new HttpError(400, "Нельзя пригласить себя");

  const { rows } = await query<{ id: string; telegram_id: string; first_name: string; can: boolean }>(
    "SELECT id, telegram_id, first_name, can_receive_bot_messages AS can FROM profiles WHERE id = $1",
    [inviteeId],
  );
  const invitee = rows[0];
  if (!invitee) throw new HttpError(404, "Пользователь не найден");
  if (m.participants.some((p) => p.id === inviteeId)) throw new HttpError(409, `${invitee.first_name} уже в этой встрече`);
  if (!invitee.can)
    throw new HttpError(409, `${invitee.first_name} не разрешил(а) боту писать. Отправьте приглашение ссылкой через Telegram.`);

  // pending -> a repeat invite is refused; declined/accepted (and then left) -> invite again
  const ins = await query(
    `INSERT INTO meetup_invitations (meetup_id, inviter_id, invitee_id) VALUES ($1, $2, $3)
     ON CONFLICT (meetup_id, invitee_id) DO UPDATE
       SET status = 'pending', inviter_id = EXCLUDED.inviter_id, created_at = now(), responded_at = NULL
     WHERE meetup_invitations.status <> 'pending'`,
    [meetupId, viewer.id, inviteeId],
  );
  if (!ins.rowCount) throw new HttpError(409, `${invitee.first_name} уже приглашён(а)`);
  await logUsageForProfile(getDb(), viewer.id, "invitation_sent", { kind: "bot" });

  const sent = await sendInvite(Number(invitee.telegram_id), inviteText(m, viewer.first_name), inviteLink(meetupId));
  if (sent.ok) return;

  // Delivery failed: do not leave an invitation nobody received.
  await query("DELETE FROM meetup_invitations WHERE meetup_id = $1 AND invitee_id = $2 AND status = 'pending'", [meetupId, inviteeId]);
  console.warn("sendMessage failed:", sent.code, sent.description);
  if (isUnreachable(sent)) {
    await query("UPDATE profiles SET can_receive_bot_messages = false, bot_unreachable_at = now() WHERE id = $1", [inviteeId]);
    throw new HttpError(409, `Бот не может написать ${invitee.first_name} (заблокирован или чат недоступен). Отправьте приглашение ссылкой через Telegram.`);
  }
  throw new HttpError(502, "Telegram сейчас не отвечает. Приглашение не отправлено, попробуйте ещё раз.");
}

export async function declineInvitation(viewerId: string, meetupId: string): Promise<void> {
  const r = await query(
    "UPDATE meetup_invitations SET status = 'declined', responded_at = now() WHERE meetup_id = $1 AND invitee_id = $2 AND status = 'pending'",
    [meetupId, viewerId],
  );
  if (!r.rowCount) throw new HttpError(404, "Приглашения нет или вы уже ответили на него");
}

// Best effort: tell the other participants that the organizer cancelled. A failure to deliver never fails the cancellation.
export async function notifyCancelled(m: Meetup, telegramIds: number[]): Promise<void> {
  const text = `Встреча отменена организатором: ${meetupTitle(m)}, ${formatWhen(m.scheduledAt)}, ${m.place.name}.`;
  await Promise.all(telegramIds.map((id) => sendInvite(id, text, inviteLink(m.id)).catch(() => undefined)));
}

export async function notifyDeleted(m: Meetup, telegramIds: number[]): Promise<void> {
  const text = `Встреча удалена организатором: ${meetupTitle(m)}, ${formatWhen(m.scheduledAt)}, ${m.place.name}.`;
  await Promise.all(telegramIds.map((id) => sendText(id, text).catch(() => undefined)));
}
