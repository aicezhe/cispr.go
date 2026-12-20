"use client";

import { isUpcoming } from "@/lib/data";
import { useStore } from "@/lib/store";
import { MeetupCard } from "@/components/MeetupCard";
import { romeTodayKey } from "@/lib/time";
import { Button, CardSkeleton, Empty } from "@/components/ui";

// One list of everything I created or joined, split by time. Cancelled meetups count as past.
export default function My() {
  const { mine, upcoming } = useStore();
  const todayKey = romeTodayKey();
  const dayKey = (iso: string) => romeTodayKey(new Date(iso).getTime());
  const today = upcoming.filter((m) => dayKey(m.scheduledAt) === todayKey);
  const later = upcoming.filter((m) => dayKey(m.scheduledAt) !== todayKey);
  const past = (mine ?? []).filter((m) => !isUpcoming(m)); // already newest first (the API sorts descending)

  return (
    <div className="pb-28">
      <div className="pt-5" />
      {mine === null ? (
        <CardSkeleton count={2} />
      ) : mine.length === 0 ? (
        <Empty
          icon="calendar"
          title="Пока пусто"
          text="Присоединитесь к готовой встрече или создайте свою, и она появится здесь."
          action={
            <div className="w-56 space-y-2">
              <Button href="/meetups">Готовые встречи</Button>
              <Button variant="ghost" href="/create">Создать встречу</Button>
            </div>
          }
        />
      ) : (
        <>
          {today.length > 0 && (
            <Section title="Мои встречи сегодня" count={today.length}>
              {today.map((m, i) => (
                <MeetupCard key={m.id} meetup={m} mode="mine" index={i} />
              ))}
            </Section>
          )}
          <Section title="Мои предстоящие встречи" count={later.length} empty="Предстоящих встреч нет.">
            {later.map((m, i) => (
              <MeetupCard key={m.id} meetup={m} mode="mine" index={i} />
            ))}
          </Section>
          {past.length > 0 && (
            <Section title="Мои прошедшие встречи" count={past.length}>
              {past.map((m, i) => (
                <MeetupCard key={m.id} meetup={m} mode="mine" index={i} />
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function Section({ title, count, empty, children }: { title: string; count: number; empty?: string; children: React.ReactNode }) {
  return (
    <section className="px-5 pb-6">
      <h2 className="mb-3 font-serif text-xl">
        {title} <span className="text-base text-muted">· {count}</span>
      </h2>
      {count === 0 ? <p className="rounded-3xl border border-dashed border-line p-4 text-sm text-muted">{empty}</p> : <div className="space-y-3">{children}</div>}
    </section>
  );
}
