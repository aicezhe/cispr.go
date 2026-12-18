import Link from "next/link";
import { Meetup, activityLabel, formatWhen, meetupTitle, seatsFree, seatsLabel } from "@/lib/data";
import { revealProps } from "@/lib/motion";
import { Icon } from "./Icon";
import { AvatarStack, Pill } from "./ui";

export function MeetupCard({ meetup: m, misses = [], index }: { meetup: Meetup; misses?: string[]; index?: number }) {
  const free = seatsFree(m);
  const reveal = index === undefined ? { className: "", style: {} } : revealProps(index);
  return (
    <Link href={`/meetup/${m.id}`} className={`press block rounded-3xl border border-line bg-cream p-5 ${reveal.className}`} style={reveal.style}>
      <div className="mb-3 flex items-center justify-between">
        <span className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-gold">
          <Icon name={m.activityType} size={18} />
          {activityLabel(m.activityType)}
        </span>
        {m.joined ? <Pill tone="navy">Вы идёте</Pill> : misses.length === 0 && free > 0 ? <Pill tone="gold">Подходит</Pill> : null}
      </div>
      <h3 className="font-serif text-[19px] leading-snug">{meetupTitle(m)}</h3>
      <div className="mt-3 space-y-1.5 text-[13px] text-muted">
        <p className="flex items-center gap-2">
          <Icon name="clock" size={16} className="shrink-0" /> {formatWhen(m.scheduledAt)}
        </p>
        <p className="flex items-center gap-2">
          <Icon name="pin" size={16} className="shrink-0" /> <span className="truncate">{m.place.name}</span>
        </p>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
        <AvatarStack people={m.participants} extra={m.invitesCount} />
        <span className="text-xs text-muted">{free > 0 ? `Ещё ${seatsLabel(free)}` : "Мест нет"}</span>
      </div>
      {misses.length > 0 && <p className="mt-3 text-xs text-gold">Не совсем то: {misses.join(", ")}</p>}
    </Link>
  );
}
