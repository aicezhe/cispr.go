"use client";

import Link from "next/link";
import { formatWhen, meetupPlace, meetupTitle } from "@/lib/data";
import { useMe, useStore } from "@/lib/store";
import { revealProps } from "@/lib/motion";
import { Icon } from "@/components/Icon";
import { Skeleton } from "@/components/ui";

// Thin gold corner brackets, borrowed from the reference design's navy card.
function Corners() {
  const c = "absolute h-4 w-4 border-gold/80";
  return (
    <>
      <i className={`${c} left-3 top-3 border-l border-t`} />
      <i className={`${c} right-3 top-3 border-r border-t`} />
      <i className={`${c} bottom-3 left-3 border-b border-l`} />
      <i className={`${c} bottom-3 right-3 border-b border-r`} />
    </>
  );
}

const CHOICES = [
  { href: "/meetups", icon: "search", title: "Готовые встречи", hint: "Присоединиться к тем, кто уже собрал группу" },
  { href: "/create", icon: "plus", title: "Создать встречу", hint: "Предложить своё занятие и место" },
] as const;

export default function Home() {
  const me = useMe();
  const { mine, upcoming } = useStore();
  const next = upcoming[0]; // sorted by time, so the first one is the nearest

  return (
    <div className="pb-28">
      <div className="flex items-center justify-between px-5 pt-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
        <img src="/parma-skyline.png" alt="Парма" width={64} height={36} className="h-9 w-auto" />
        <span className="flex items-center gap-1.5 rounded-full border border-line bg-cream px-3 py-1.5 text-xs">
          <Icon name="pin" size={14} className="text-gold" /> Парма
        </span>
      </div>

      {/* Актуальное: always the very first thing on the screen */}
      <section className="px-5 pt-6">
        <h2 className="mb-3 font-serif text-2xl">Актуальное</h2>
        {mine === null ? (
          <Skeleton className="h-[188px] rounded-3xl" />
        ) : next ? (
          <>
            <Link href={`/meetups/${next.id}`} className="press fade-in relative block rounded-3xl bg-navy px-7 py-8 text-cream">
              <Corners />
              <span className="inline-block rounded-full border border-gold/70 px-3 py-0.5 text-[11px] uppercase tracking-[0.14em] text-gold">
                Ближайшая встреча
              </span>
              <h3 className="mt-5 pr-8 font-serif text-2xl leading-snug">{meetupTitle(next)}</h3>
              <p className="mt-3 flex items-center gap-2 text-sm text-cream/70">
                <Icon name="clock" size={16} className="shrink-0 text-gold" /> {formatWhen(next.scheduledAt)}
              </p>
              <p className="mt-1.5 flex items-center gap-2 text-sm text-cream/70">
                <Icon name="pin" size={16} className="shrink-0 text-gold" /> <span className="truncate">Место встречи: {meetupPlace(next)}</span>
              </p>
              <Icon name="arrow" className="absolute bottom-8 right-7 text-gold" />
            </Link>
            {upcoming.length > 1 && (
              <Link href="/my" className="mt-3 flex items-center justify-center gap-1 text-sm text-muted">
                Все мои встречи ({upcoming.length}) <Icon name="chevron" size={14} />
              </Link>
            )}
          </>
        ) : (
          <div className="fade-in relative rounded-3xl bg-navy px-7 py-8 text-cream">
            <Corners />
            <p className="font-serif text-base italic text-gold">Ciao, {me.firstName}</p>
            <h3 className="mt-1 font-serif text-2xl leading-snug">Пока ничего не запланировано</h3>
            <p className="mt-2 text-sm leading-relaxed text-cream/70">Выберите занятие ниже, и мы найдём тех, кто хочет того же.</p>
          </div>
        )}
      </section>

      <section className="px-5 pt-9">
        <h2 className="mb-3 font-serif text-2xl">Что дальше?</h2>
        <ul className="divide-y divide-line rounded-3xl border border-line bg-cream">
          {CHOICES.map((c, i) => (
            <li key={c.href} {...revealProps(i)}>
              <Link href={c.href} className="press flex w-full items-center gap-4 px-5 py-5 active:bg-navy/5">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gold/50 text-gold">
                  <Icon name={c.icon} size={22} />
                </span>
                <span className="flex-1">
                  <span className="block font-serif text-[19px] leading-tight">{c.title}</span>
                  <span className="block text-xs text-muted">{c.hint}</span>
                </span>
                <Icon name="chevron" size={16} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
