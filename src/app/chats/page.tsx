"use client";

import Link from "next/link";
import { activityLabel, formatWhen, meetupTitle } from "@/lib/data";
import { revealProps } from "@/lib/motion";
import { useStore } from "@/lib/store";
import { Icon } from "@/components/Icon";
import { Button, CardSkeleton, Empty } from "@/components/ui";

export default function Chats() {
  const { mine, upcoming, notes } = useStore();
  return (
    <div className="pb-28">
      <h1 className="px-5 pb-4 pt-5 font-serif text-3xl">Чаты</h1>
      {mine === null ? (
        <CardSkeleton count={2} />
      ) : upcoming.length === 0 ? (
        <Empty icon="chat" title="Чатов пока нет" text="Присоединитесь к встрече, и здесь появится чат с группой." action={<Button href="/">Найти встречу</Button>} />
      ) : (
        <ul className="mx-5 divide-y divide-line rounded-3xl border border-line bg-cream">
          {upcoming.map((m, i) => {
            const last = notes[m.id]?.at(-1);
            return (
              <li key={m.id} {...revealProps(i)}>
                <Link href={`/chats/${m.id}`} className="press flex items-center gap-4 p-4 active:bg-navy/5">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gold/50 text-gold">
                    <Icon name={m.activityType} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-serif text-[16px]">{meetupTitle(m)}</span>
                    <span className="block truncate text-[13px] text-muted">
                      {last ? last.text : `${activityLabel(m.activityType)} · ${formatWhen(m.scheduledAt)}`}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
