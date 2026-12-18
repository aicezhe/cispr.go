"use client";

import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Meetup, SLOTS, activityLabel, peopleLabel, rank } from "@/lib/data";
import { useApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Icon } from "@/components/Icon";
import { MeetupCard } from "@/components/MeetupCard";
import { Button, CardSkeleton, Empty, ErrorBox, Header } from "@/components/ui";

export default function Results() {
  const router = useRouter();
  const { criteria } = useStore();
  const { data, error, loading, reload } = useApi<Meetup[]>(criteria.activity ? `/api/meetups?type=${criteria.activity}` : null);

  useEffect(() => {
    if (!criteria.activity) router.replace("/");
  }, [criteria.activity, router]);

  const matches = useMemo(() => rank(data ?? [], criteria), [data, criteria]);
  if (!criteria.activity) return null;

  const exact = matches.filter((m) => m.misses.length === 0);
  const near = matches.filter((m) => m.misses.length > 0);

  // Human-readable summary of the wishes, e.g. "С вами ещё 1 · 4 человека · Завтра"
  const chips = [
    criteria.company === "group" && criteria.companions.length > 0 && `С вами ещё ${criteria.companions.length}`,
    criteria.people !== null && peopleLabel(criteria.people),
    criteria.slot !== "any" && SLOTS.find((s) => s.id === criteria.slot)!.label,
    criteria.venue === "custom"
      ? `Своё место: ${criteria.customPlace}`
      : criteria.venue !== "any" && (data?.find((m) => m.place.id === criteria.venue)?.place.name ?? "Выбранное место"),
  ].filter(Boolean) as string[];

  const create = (
    <div className="px-5 pt-6">
      <Button variant="ghost" href="/create">
        <Icon name="plus" size={18} /> Создать свою встречу
      </Button>
    </div>
  );

  return (
    <div className="pb-10">
      <Header
        title={activityLabel(criteria.activity)}
        right={
          <button onClick={() => router.push("/find")} aria-label="Изменить фильтры" className="flex h-10 w-10 items-center justify-center rounded-full active:bg-navy/5">
            <Icon name="sliders" />
          </button>
        }
      />
      <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-5">
        {(chips.length ? chips : ["Без ограничений"]).map((c) => (
          <span key={c} className="shrink-0 rounded-full border border-gold/60 px-3 py-1 text-xs text-gold">
            {c}
          </span>
        ))}
      </div>

      {error && <ErrorBox message={error.message} onRetry={reload} />}
      {loading && !data && !error && <CardSkeleton />}

      {data && data.length === 0 && (
        <>
          <Empty icon="search" title="Пока нет встреч" text="В этой категории ещё никто ничего не запланировал. Станьте первым, и другие смогут к вам присоединиться." />
          <div className="-mt-8">{create}</div>
        </>
      )}

      {exact.length > 0 && (
        <section className="space-y-3 px-5">
          <h2 className="font-serif text-xl">Подходят вам · {exact.length}</h2>
          {exact.map(({ meetup }, i) => (
            <MeetupCard key={meetup.id} meetup={meetup} index={i} />
          ))}
        </section>
      )}

      {exact.length === 0 && matches.length > 0 && (
        <p className="mx-5 mb-2 rounded-3xl border border-dashed border-gold/60 p-4 text-sm leading-relaxed text-muted">
          Точных совпадений нет. Вот встречи, которые близки к вашим пожеланиям, или создайте свою.
        </p>
      )}

      {near.length > 0 && (
        <section className="space-y-3 px-5 pt-7">
          <h2 className="font-serif text-xl">Почти подходят</h2>
          {near.map(({ meetup, misses }, i) => (
            <MeetupCard key={meetup.id} meetup={meetup} misses={misses} index={i} />
          ))}
        </section>
      )}

      {data && data.length > 0 && create}
    </div>
  );
}
