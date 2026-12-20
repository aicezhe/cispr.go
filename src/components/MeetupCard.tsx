"use client";

import { useState } from "react";
import Link from "next/link";
import { Meetup, activityLabel, formatWhen, isUpcoming, meetupPlace, meetupTitle, statusLabel } from "@/lib/data";
import { revealProps } from "@/lib/motion";
import { api, ApiError } from "@/lib/api";
import { useStore } from "@/lib/store";
import { haptic } from "@/lib/telegram";
import { Icon } from "./Icon";
import { AvatarStack, Button, Pill, Sheet } from "./ui";

// mode "ready": a meetup from the catalogue of open meetups (shows the organiser and joined/max).
// mode "mine": one of my own meetups (shows my role and the status instead).
export function MeetupCard({ meetup: m, mode = "ready", index }: { meetup: Meetup; mode?: "ready" | "mine"; index?: number }) {
  const reveal = index === undefined ? { className: "", style: {} } : revealProps(index);
  const taken = m.participants.length + m.invitesCount;
  const past = !isUpcoming(m);
  const { refreshMine, showToast } = useStore();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const deletable = mode === "mine" && m.isCreator;
  const remove = async () => {
    setBusy(true);
    try {
      await api(`/api/meetups/${m.id}`, { method: "DELETE" });
      haptic("success");
      showToast("Встреча удалена");
      setConfirm(false);
      await refreshMine();
    } catch (e) {
      haptic("error");
      showToast(e instanceof ApiError ? e.message : "Не получилось удалить");
    } finally {
      setBusy(false);
    }
  };
  const card = (
    <Link
      href={`/meetups/${m.id}`}
      className={`press block rounded-3xl border border-line bg-cream p-5 ${past && mode === "mine" ? "opacity-75" : ""} ${reveal.className}`}
      style={reveal.style}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-gold">
          <Icon name={m.activityType} size={18} />
          {activityLabel(m.activityType)}
        </span>
        {mode === "mine" ? (
          <span className="flex shrink-0 items-center gap-1.5">
            {m.isPrivate && <Pill tone="gold">Приватная</Pill>}
            <Pill tone={past ? "line" : "navy"}>{statusLabel(m)}</Pill>
          </span>
        ) : m.joined ? (
          <Pill tone="navy">Вы идёте</Pill>
        ) : null}
      </div>
      <h3 className="font-serif text-[19px] leading-snug">{meetupTitle(m)}</h3>
      <div className="mt-3 space-y-1.5 text-[13px] text-muted">
        <p className="flex items-center gap-2">
          <Icon name="clock" size={16} className="shrink-0" /> {formatWhen(m.scheduledAt)}
        </p>
        <p className="flex items-center gap-2">
          <Icon name="pin" size={16} className="shrink-0" /> <span className="truncate">Место встречи: {meetupPlace(m)}</span>
        </p>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
        <span className={deletable ? "pl-9" : ""}><AvatarStack people={m.participants} extra={m.invitesCount} /></span>
        <span className="text-right text-xs text-muted">
          {mode === "ready" && <span className="block">Организатор: {m.creator.firstName}</span>}
          {mode === "mine" && <span className="block text-gold">{m.isCreator ? "Вы организатор" : "Вы участник"}</span>}
          <span className="block text-navy">
            {taken} из {m.maxPeople}
          </span>
        </span>
      </div>
    </Link>
  );
  if (!deletable) return card;
  return (
    <div className="relative">
      {card}
      <button onClick={() => setConfirm(true)} aria-label="Удалить встречу" className="press absolute bottom-3 left-3 flex h-8 w-8 items-center justify-center rounded-full text-muted">
        <Icon name="trash" size={16} />
      </button>
      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Удалить встречу?">
        <p className="mb-6 mt-2 text-sm leading-relaxed text-muted">Встреча исчезнет совсем, вернуть её нельзя.{!past && m.participants.length > 1 ? " Остальные участники получат уведомление." : ""}</p>
        <div className="space-y-2">
          <Button onClick={remove} busy={busy}>Да, удалить</Button>
          <Button variant="ghost" onClick={() => setConfirm(false)}>Не удалять</Button>
        </div>
      </Sheet>
    </div>
  );
}
