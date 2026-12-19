import { requireViewer } from "@/server/auth";
import { handle, readJson, uuid, HttpError } from "@/server/http";
import { createMeetup, readyMeetups } from "@/server/meetups";
import { activity, int, invites, text } from "@/server/validate";

export const GET = handle(async (req) => {
  const me = await requireViewer(req);
  const type = new URL(req.url).searchParams.get("type");
  return readyMeetups(me.id, type && type !== "all" ? activity(type) : null);
});

export const POST = handle(async (req) => {
  const me = await requireViewer(req);
  const b = await readJson(req);
  const scheduledAt = new Date(String(b.scheduledAt));
  if (Number.isNaN(scheduledAt.getTime())) throw new HttpError(400, "Некорректная дата");
  const id = await createMeetup(me.id, {
    activityType: activity(b.activityType),
    placeId: b.placeId ? uuid(b.placeId, "id места") : null,
    customPlace: text(b.customPlace, 120),
    scheduledAt,
    title: text(b.title, 80),
    description: text(b.description, 500),
    minPeople: int(b.minPeople, "Минимум людей", 2, 30),
    maxPeople: int(b.maxPeople, "Максимум людей", 2, 30),
    invites: invites(b.invites),
  });
  return { id };
});
