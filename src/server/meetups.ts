// All database work for places and meetups. Route handlers stay thin and call these functions.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getDb, query } from "@/lib/db";
import type { ActivityId, Meetup, MeetupStatus, Person, Place } from "@/lib/data";
import { logUsageForProfile } from "../analytics/usage.ts";
import { HttpError } from "./http";

// ---- places -------------------------------------------------------------------

type PlaceRow = {
  id: string; name: string; address: string | null; website: string | null;
  lat: number | null; lon: number | null; starts_at: Date | null;
};
const toPlace = (r: PlaceRow): Place => ({
  id: r.id, name: r.name, address: r.address, website: r.website, lat: r.lat, lon: r.lon,
  startsAt: r.starts_at ? r.starts_at.toISOString() : null,
});

// Suggested places for one activity: permanent places plus upcoming events. Places typed in by
// users (source = 'user') are not suggested to everybody.
export async function listPlaces(type: ActivityId): Promise<Place[]> {
  const { rows } = await query<PlaceRow>(
    `SELECT id, name, address, website, lat, lon, starts_at FROM places
     WHERE activity_type = $1 AND source <> 'user' AND (starts_at IS NULL OR starts_at > now())
     ORDER BY starts_at NULLS FIRST, name LIMIT 60`,
    [type],
  );
  return rows.map(toPlace);
}

// A place the user typed in becomes a catalogue row (source = 'user'), because every meetup needs one.
// Columns that are NOT NULL in the type-specific tables get neutral defaults.
const CUSTOM_PLACE_SQL: Record<ActivityId, string> = {
  theater: `INSERT INTO activity_theater (name, source, source_id, venue_type) VALUES ($1, 'user', $2, 'theatre') RETURNING id`,
  walk: `INSERT INTO activity_walk (name, source, source_id) VALUES ($1, 'user', $2) RETURNING id`,
  cinema: `INSERT INTO activity_cinema (name, source, source_id, film_title, language) VALUES ($1, 'user', $2, $1, 'unknown') RETURNING id`,
  cafe: `INSERT INTO activity_cafe (name, source, source_id) VALUES ($1, 'user', $2) RETURNING id`,
  sport: `INSERT INTO activity_sport (name, source, source_id, sport_kind) VALUES ($1, 'user', $2, 'other') RETURNING id`,
  board_games: `INSERT INTO activity_board_games (name, source, source_id) VALUES ($1, 'user', $2) RETURNING id`,
  club: `INSERT INTO activity_club (name, source, source_id) VALUES ($1, 'user', $2) RETURNING id`,
  trip: `INSERT INTO activity_trip (name, source, source_id) VALUES ($1, 'user', $2) RETURNING id`,
};

async function createCustomPlace(db: PoolClient, type: ActivityId, name: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(CUSTOM_PLACE_SQL[type], [name, randomUUID()]);
  return rows[0].id;
}

// ---- reading meetups ----------------------------------------------------------

type MeetupRow = {
  id: string; activity_type: ActivityId; title: string | null; description: string | null;
  scheduled_at: Date; min_people: number; max_people: number; status: MeetupStatus; creator_id: string; is_private: boolean;
  creator: Person; place: PlaceRow & { startsAt?: string }; participants: Person[]; invites_count: number; my_invites: string[];
  my_invitation: { status: "pending" | "accepted" | "declined"; inviter: string } | null;
};

// One query returns a meetup together with its place, participants and invite counts.
// $1 is always the viewer (the current user).
const SELECT = `
  SELECT m.id, m.activity_type, m.title, m.description, m.scheduled_at, m.min_people, m.max_people, m.status, m.creator_id, m.is_private,
    jsonb_build_object('id', cr.id, 'firstName', cr.first_name, 'username', cr.username, 'photoUrl', cr.photo_url) AS creator,
    jsonb_build_object('id', p.id, 'name', p.name, 'address', p.address, 'website', p.website,
                       'lat', p.lat, 'lon', p.lon, 'startsAt', p.starts_at) AS place,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pr.id, 'firstName', pr.first_name,
                                                  'username', pr.username, 'photoUrl', pr.photo_url) ORDER BY mp.joined_at)
              FROM meetup_participants mp JOIN profiles pr ON pr.id = mp.profile_id
              WHERE mp.meetup_id = m.id AND mp.status = 'joined'), '[]'::jsonb) AS participants,
    (SELECT count(*)::int FROM meetup_invites i WHERE i.meetup_id = m.id) AS invites_count,
    COALESCE((SELECT jsonb_agg(i.telegram_username ORDER BY i.created_at)
              FROM meetup_invites i WHERE i.meetup_id = m.id AND i.inviter_id = $1), '[]'::jsonb) AS my_invites,
    (SELECT jsonb_build_object('status', iv.status, 'inviter', ip.first_name)
       FROM meetup_invitations iv JOIN profiles ip ON ip.id = iv.inviter_id
      WHERE iv.meetup_id = m.id AND iv.invitee_id = $1) AS my_invitation
  FROM meetups m
  JOIN places p ON p.activity_type = m.activity_type AND p.id = m.activity_id
  JOIN profiles cr ON cr.id = m.creator_id`;

function toMeetup(r: MeetupRow, viewerId: string): Meetup {
  const place = r.place as unknown as Place;
  return {
    id: r.id, activityType: r.activity_type, title: r.title, description: r.description,
    scheduledAt: r.scheduled_at.toISOString(), minPeople: r.min_people, maxPeople: r.max_people,
    status: r.status, creatorId: r.creator_id, creator: r.creator, place,
    participants: r.participants, invitesCount: r.invites_count, myInvites: r.my_invites,
    joined: r.participants.some((p) => p.id === viewerId), isCreator: r.creator_id === viewerId, isPrivate: r.is_private,
    myInvitation: r.my_invitation,
  };
}

// "Ready meetups": open (not full, not cancelled), in the future, made by somebody else.
// type = null means every activity type.
export async function readyMeetups(viewerId: string, type: ActivityId | null): Promise<Meetup[]> {
  const { rows } = await query<MeetupRow>(
    `${SELECT} WHERE m.status = 'open' AND NOT m.is_private AND m.scheduled_at > now() AND m.creator_id <> $1
       AND ($2::activity_type IS NULL OR m.activity_type = $2::activity_type)
     ORDER BY m.scheduled_at LIMIT 100`,
    [viewerId, type],
  );
  return rows.map((r) => toMeetup(r, viewerId));
}

// Everything I created or take part in, past and future. The client splits it into sections.
export async function myMeetups(viewerId: string): Promise<Meetup[]> {
  const { rows } = await query<MeetupRow>(
    `${SELECT} WHERE m.creator_id = $1
        OR EXISTS (SELECT 1 FROM meetup_participants mp WHERE mp.meetup_id = m.id AND mp.profile_id = $1 AND mp.status = 'joined')
     ORDER BY m.scheduled_at DESC LIMIT 200`,
    [viewerId],
  );
  return rows.map((r) => toMeetup(r, viewerId));
}

export async function getMeetup(viewerId: string, id: string): Promise<Meetup> {
  const { rows } = await query<MeetupRow>(`${SELECT} WHERE m.id = $2`, [viewerId, id]);
  if (!rows[0]) throw new HttpError(404, "Встреча не найдена");
  return toMeetup(rows[0], viewerId);
}

// ---- writing meetups ------------------------------------------------------------

async function inTransaction<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getDb().connect();
  try {
    await db.query("BEGIN");
    const out = await fn(db);
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

// Seats in use = joined participants + invited friends.
async function seats(db: PoolClient, meetupId: string) {
  const { rows } = await db.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM meetup_participants WHERE meetup_id = $1 AND status = 'joined')::int
          + (SELECT count(*) FROM meetup_invites WHERE meetup_id = $1)::int AS n`,
    [meetupId],
  );
  return rows[0].n;
}

// Keeps meetups.status in step with the seat count (open <-> full). Cancelled/done are left alone.
async function syncStatus(db: PoolClient, meetupId: string) {
  await db.query(
    `UPDATE meetups SET status = CASE WHEN $2 >= max_people THEN 'full'::meetup_status ELSE 'open'::meetup_status END,
                        updated_at = now()
     WHERE id = $1 AND status IN ('open', 'full')`,
    [meetupId, await seats(db, meetupId)],
  );
}

export type CreateInput = {
  activityType: ActivityId;
  placeId: string | null;
  customPlace: string | null;
  scheduledAt: Date;
  title: string | null;
  description: string | null;
  minPeople: number;
  maxPeople: number;
  isPrivate?: boolean;
};

export async function createMeetup(viewerId: string, input: CreateInput): Promise<string> {
  const id = await createMeetupRow(viewerId, input);
  await logUsageForProfile(getDb(), viewerId, "meetup_created", { kind: input.activityType });
  return id;
}

async function createMeetupRow(viewerId: string, input: CreateInput): Promise<string> {
  if (input.scheduledAt.getTime() < Date.now() + 5 * 60_000) throw new HttpError(400, "Выберите время в будущем");
  if (input.minPeople > input.maxPeople) throw new HttpError(400, "Минимум не может быть больше максимума");

  return inTransaction(async (db) => {
    let placeId = input.placeId;
    if (placeId) {
      // activity_id has no database foreign key (it can point at 7 tables), so the check lives here.
      const ok = await db.query("SELECT 1 FROM places WHERE activity_type = $1 AND id = $2", [input.activityType, placeId]);
      if (!ok.rowCount) throw new HttpError(400, "Такого места нет в каталоге");
    } else if (input.customPlace) {
      placeId = await createCustomPlace(db, input.activityType, input.customPlace);
    } else {
      throw new HttpError(400, "Выберите место");
    }

    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO meetups (creator_id, activity_type, activity_id, title, description, scheduled_at, min_people, max_people, is_private)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [viewerId, input.activityType, placeId, input.title, input.description, input.scheduledAt, input.minPeople, input.maxPeople, input.isPrivate === true],
    );
    const id = rows[0].id;
    await db.query("INSERT INTO meetup_participants (meetup_id, profile_id) VALUES ($1, $2)", [id, viewerId]);
    await syncStatus(db, id);
    return id;
  });
}

export async function joinMeetup(viewerId: string, meetupId: string) {
  let accepted = false;
  await inTransaction(async (db) => {
    // FOR UPDATE locks the meetup row, so two people joining the last seat at once cannot both succeed.
    const { rows } = await db.query<{ status: MeetupStatus; max_people: number; scheduled_at: Date }>(
      "SELECT status, max_people, scheduled_at FROM meetups WHERE id = $1 FOR UPDATE",
      [meetupId],
    );
    const m = rows[0];
    if (!m) throw new HttpError(404, "Встреча не найдена");
    if (m.status === "cancelled" || m.status === "done" || m.scheduled_at.getTime() < Date.now()) throw new HttpError(409, "Эта встреча уже закрыта");

    const mine = await db.query("SELECT 1 FROM meetup_participants WHERE meetup_id = $1 AND profile_id = $2 AND status = 'joined'", [meetupId, viewerId]);
    if (mine.rowCount) throw new HttpError(409, "Вы уже в этой встрече");

    if ((await seats(db, meetupId)) + 1 > m.max_people) throw new HttpError(409, "Мест уже нет");

    await db.query(
      `INSERT INTO meetup_participants (meetup_id, profile_id) VALUES ($1, $2)
       ON CONFLICT (meetup_id, profile_id) DO UPDATE SET status = 'joined', joined_at = now()`,
      [meetupId, viewerId],
    );
    // Joining answers an invitation addressed to me, if there is a pending one.
    const inv = await db.query("UPDATE meetup_invitations SET status = 'accepted', responded_at = now() WHERE meetup_id = $1 AND invitee_id = $2 AND status = 'pending'", [meetupId, viewerId]);
    accepted = (inv.rowCount ?? 0) > 0;
    await syncStatus(db, meetupId);
  });
  if (accepted) await logUsageForProfile(getDb(), viewerId, "invitation_accepted", { kind: "bot" });
}

export async function leaveMeetup(viewerId: string, meetupId: string) {
  await inTransaction(async (db) => {
    const lock = await db.query("SELECT 1 FROM meetups WHERE id = $1 FOR UPDATE", [meetupId]);
    if (!lock.rowCount) throw new HttpError(404, "Встреча не найдена");

    // Keep the row with status 'left' (history), and release the seats of the friends this person brought.
    const r = await db.query(
      "UPDATE meetup_participants SET status = 'left' WHERE meetup_id = $1 AND profile_id = $2 AND status = 'joined'",
      [meetupId, viewerId],
    );
    if (!r.rowCount) throw new HttpError(409, "Вы не участвуете в этой встрече");
    await db.query("DELETE FROM meetup_invites WHERE meetup_id = $1 AND inviter_id = $2", [meetupId, viewerId]);

    // Nobody left: the meetup is cancelled. Otherwise reopen it if it was full.
    const left = await db.query("SELECT 1 FROM meetup_participants WHERE meetup_id = $1 AND status = 'joined'", [meetupId]);
    if (!left.rowCount) await db.query("UPDATE meetups SET status = 'cancelled', updated_at = now() WHERE id = $1", [meetupId]);
    else await syncStatus(db, meetupId);
  });
}

// The organizer cancels an upcoming meetup. Returns the other participants (to tell them), the row stays as history with status 'cancelled'.
export async function cancelMeetup(viewerId: string, meetupId: string): Promise<{ telegramIds: number[] }> {
  return inTransaction(async (db) => {
    const { rows } = await db.query<{ creator_id: string; status: MeetupStatus; scheduled_at: Date }>("SELECT creator_id, status, scheduled_at FROM meetups WHERE id = $1 FOR UPDATE", [meetupId]);
    const m = rows[0];
    if (!m) throw new HttpError(404, "Встреча не найдена");
    if (m.creator_id !== viewerId) throw new HttpError(403, "Отменить встречу может только организатор");
    if (m.status === "cancelled") throw new HttpError(409, "Встреча уже отменена");
    if (m.status === "done" || m.scheduled_at.getTime() < Date.now()) throw new HttpError(409, "Встреча уже прошла");
    await db.query("UPDATE meetups SET status = 'cancelled', updated_at = now() WHERE id = $1", [meetupId]);
    await db.query("UPDATE meetup_invitations SET status = 'declined', responded_at = now() WHERE meetup_id = $1 AND status = 'pending'", [meetupId]);
    const who = await db.query<{ telegram_id: string }>(
      `SELECT p.telegram_id FROM meetup_participants mp JOIN profiles p ON p.id = mp.profile_id
        WHERE mp.meetup_id = $1 AND mp.status = 'joined' AND mp.profile_id <> $2 AND p.can_receive_bot_messages AND p.telegram_id > 0`,
      [meetupId, viewerId],
    );
    return { telegramIds: who.rows.map((r) => Number(r.telegram_id)) };
  });
}

// The organizer deletes a meetup for good (any state). Participants of a meetup that was still going to happen are returned so they can be told.
export async function deleteMeetup(viewerId: string, meetupId: string): Promise<{ telegramIds: number[]; title: string }> {
  return inTransaction(async (db) => {
    const { rows } = await db.query<{ creator_id: string; status: MeetupStatus; scheduled_at: Date; title: string | null; activity_type: ActivityId }>(
      "SELECT creator_id, status, scheduled_at, title, activity_type FROM meetups WHERE id = $1 FOR UPDATE", [meetupId]);
    const m = rows[0];
    if (!m) throw new HttpError(404, "Встреча не найдена");
    if (m.creator_id !== viewerId) throw new HttpError(403, "Удалить встречу может только организатор");
    const live = (m.status === "open" || m.status === "full") && m.scheduled_at.getTime() > Date.now();
    const who = live
      ? await db.query<{ telegram_id: string }>(
          `SELECT p.telegram_id FROM meetup_participants mp JOIN profiles p ON p.id = mp.profile_id
            WHERE mp.meetup_id = $1 AND mp.status = 'joined' AND mp.profile_id <> $2 AND p.can_receive_bot_messages AND p.telegram_id > 0`, [meetupId, viewerId])
      : { rows: [] as { telegram_id: string }[] };
    await db.query("DELETE FROM meetups WHERE id = $1", [meetupId]); // participants, invites and invitations go with it (ON DELETE CASCADE)
    return { telegramIds: who.rows.map((r) => Number(r.telegram_id)), title: m.title ?? "" };
  });
}
