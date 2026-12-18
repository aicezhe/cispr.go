"use client";

import { useStore } from "@/lib/store";
import { MeetupCard } from "@/components/MeetupCard";
import { Button, CardSkeleton, Empty } from "@/components/ui";

export default function My() {
  const { mine } = useStore();
  return (
    <div className="pb-28">
      <h1 className="px-5 pb-4 pt-5 font-serif text-3xl">Мои встречи</h1>
      {mine === null ? (
        <CardSkeleton count={2} />
      ) : mine.length === 0 ? (
        <Empty icon="calendar" title="Пока пусто" text="Выберите занятие на главной, и первая встреча появится здесь." action={<Button href="/">Найти встречу</Button>} />
      ) : (
        <div className="space-y-3 px-5">
          {mine.map((m, i) => (
            <MeetupCard key={m.id} meetup={m} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}
