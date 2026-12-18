"use client";

import { use, useState } from "react";
import Link from "next/link";
import { Meetup, activityLabel, formatWhen, meetupTitle, peopleLabel, seatsFree, seatsLabel, seatsTaken } from "@/lib/data";
import { api, useApi, ApiError } from "@/lib/api";
import { useStore } from "@/lib/store";
import { haptic } from "@/lib/telegram";
import { Icon } from "@/components/Icon";
import { Avatar, Button, Empty, ErrorBox, Header, Pill, Sheet, Skeleton } from "@/components/ui";

// In Next 16 `params` is a Promise; React's `use()` unwraps it inside a client component.
export default function MeetupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: m, error, reload } = useApi<Meetup>(`/api/meetups/${id}`);
  const { criteria, refreshMine, showToast } = useStore();
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  if (error?.status === 404 || error?.status === 400)
    return (
      <>
        <Header />
        <Empty icon="search" title="Встреча не найдена" text="Возможно, её уже удалили." action={<Button href="/">На главную</Button>} />
      </>
    );
  if (error) return <><Header /><ErrorBox message={error.message} onRetry={reload} /></>;
  if (!m)
    return (
      <>
        <Header />
        <div className="space-y-4 px-5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-9 w-4/5" />
          <Skeleton className="h-44 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
        </div>
      </>
    );

  // Friends tagged in the search wizard come along when joining; if already in, show the ones saved earlier.
  const friends = m.joined ? m.myInvites : criteria.company === "group" ? criteria.companions : [];
  const need = m.joined ? 0 : 1 + friends.length; // seats required to join
  const free = seatsFree(m);
  const closed = m.status === "cancelled" || m.status === "done" || new Date(m.scheduledAt) < new Date();
  const fits = free >= need;

  // Run a join/leave request, then refresh this screen and the "mine" list.
  const act = async (kind: "join" | "leave") => {
    setBusy(true);
    try {
      await api(`/api/meetups/${m.id}/${kind}`, { body: kind === "join" ? { invites: friends } : {} });
      haptic("success");
      showToast(kind === "join" ? (friends.length ? `Вы и ещё ${friends.length} в группе` : "Вы в группе") : "Вы вышли из группы");
      setConfirmLeave(false);
      reload();
      await refreshMine();
    } catch (e) {
      haptic("error");
      showToast(e instanceof ApiError ? e.message : "Не получилось");
      reload();
    } finally {
      setBusy(false);
    }
  };

  const banner = m.status === "cancelled" ? "Встреча отменена" : closed ? "Встреча уже прошла" : null;

  return (
    <div className="flex flex-1 flex-col">
      <Header />
      <div className="flex-1 px-5 pb-6">
        <span className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-gold">
          <Icon name={m.activityType} size={18} /> {activityLabel(m.activityType)}
        </span>
        <h1 className="mb-5 mt-3 font-serif text-3xl leading-tight">{meetupTitle(m)}</h1>
        {banner && <p className="mb-4 rounded-3xl border border-dashed border-gold/60 p-4 text-sm text-muted">{banner}</p>}

        <div className="divide-y divide-line rounded-3xl border border-line bg-cream">
          <Row icon="clock" label="Когда" value={formatWhen(m.scheduledAt)} />
          <Row icon="pin" label="Где" value={m.place.name} sub={m.place.address ?? undefined} href={m.place.website ?? undefined} />
          <Row
            icon="users"
            label="Группа"
            value={`${seatsTaken(m)} из ${m.maxPeople}${free > 0 ? ` · свободно ${free}` : " · мест нет"}`}
          />
        </div>

        {m.description && (
          <>
            <h2 className="mb-2 mt-7 font-serif text-xl">О встрече</h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-muted">{m.description}</p>
          </>
        )}

        <h2 className="mb-3 mt-7 font-serif text-xl">Кто идёт</h2>
        <ul className="space-y-3">
          {m.participants.map((p) => (
            <li key={p.id} className="flex items-center gap-3">
              <Avatar person={p} size={40} />
              <span className="flex-1 text-sm">
                {p.firstName}
                {p.username && <span className="text-muted"> @{p.username}</span>}
              </span>
              {p.id === m.creatorId && <Pill tone="gold">Организатор</Pill>}
            </li>
          ))}
          {m.invitesCount > 0 && (
            <li className="flex items-center gap-3 text-muted">
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-gold/50 text-gold">
                <Icon name="users" size={18} />
              </span>
              <span className="text-sm">
                {m.invitesCount} {m.invitesCount === 1 ? "друг приглашён" : "друзей приглашено"} по Telegram
                {m.myInvites.length > 0 && <span> · ваши: {m.myInvites.map((h) => "@" + h).join(", ")}</span>}
              </span>
            </li>
          )}
          {!closed &&
            Array.from({ length: Math.min(free, 3) }).map((_, i) => (
              <li key={i} className="flex items-center gap-3 text-muted">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-line">
                  <Icon name="plus" size={14} />
                </span>
                <span className="text-sm">Свободное место</span>
              </li>
            ))}
        </ul>
      </div>

      {!closed && (
        <div className="sticky bottom-0 space-y-2 border-t border-line bg-page px-5 pb-6 pt-4">
          {m.joined ? (
            <>
              <Button href={`/chats/${m.id}`}>
                <Icon name="chat" size={18} /> Открыть чат группы
              </Button>
              <button onClick={() => setConfirmLeave(true)} className="w-full py-2 text-xs text-muted">
                Покинуть встречу
              </button>
            </>
          ) : (
            <>
              {need > 1 && (
                <p className="text-center text-xs text-muted">
                  {fits ? `Нужно мест: ${need} (вы и ${friends.map((h) => "@" + h).join(", ")})` : `Свободно ${seatsLabel(free)}, а вам нужно ${peopleLabel(need)}`}
                </p>
              )}
              <Button onClick={() => act("join")} disabled={!fits} busy={busy}>
                {!fits ? "Не хватит мест" : need > 1 ? "Присоединиться с компанией" : "Присоединиться"}
              </Button>
            </>
          )}
        </div>
      )}

      <Sheet open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Покинуть встречу?">
        <p className="mb-6 mt-2 text-sm leading-relaxed text-muted">
          {m.myInvites.length > 0 ? "Приглашённые вами друзья тоже освободят места. " : ""}
          {m.participants.length === 1 ? "Вы единственный участник, встреча будет отменена." : "Место достанется другим."}
        </p>
        <div className="space-y-2">
          <Button onClick={() => act("leave")} busy={busy}>Да, покинуть</Button>
          <Button variant="ghost" onClick={() => setConfirmLeave(false)}>Остаться</Button>
        </div>
      </Sheet>
    </div>
  );
}

function Row({ icon, label, value, sub, href }: { icon: "clock" | "pin" | "users"; label: string; value: string; sub?: string; href?: string }) {
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <Icon name={icon} className="shrink-0 text-gold" />
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-muted">{label}</p>
        <p className="text-sm">{value}</p>
        {sub && <p className="text-xs text-muted">{sub}</p>}
        {href && (
          <Link href={href} target="_blank" rel="noopener noreferrer" className="text-xs text-gold underline">
            Сайт
          </Link>
        )}
      </div>
    </div>
  );
}
