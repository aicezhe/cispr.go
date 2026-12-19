"use client";

import { ACTIVITIES, Meetup, activityLabel } from "@/lib/data";
import { useApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Icon } from "@/components/Icon";
import { MeetupCard } from "@/components/MeetupCard";
import { Button, CardSkeleton, Chip, Empty, ErrorBox, Header } from "@/components/ui";

// "Готовые встречи": open meetups made by other people. The type chip is kept in the store, so it survives
// opening a meetup and coming back.
export default function ReadyMeetups() {
  const { readyFilter, setReadyFilter } = useStore();
  const { data, error, loading, reload } = useApi<Meetup[]>(`/api/meetups?type=${readyFilter}`);

  return (
    <div className="flex flex-1 flex-col pb-10">
      <Header title="Готовые встречи" />
      <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-5">
        <Chip active={readyFilter === "all"} onClick={() => setReadyFilter("all")}>
          Все
        </Chip>
        {ACTIVITIES.map((a) => (
          <Chip key={a.id} active={readyFilter === a.id} onClick={() => setReadyFilter(a.id)}>
            {a.label}
          </Chip>
        ))}
      </div>

      {error && !data && <ErrorBox message={error.message} onRetry={reload} />}
      {loading && !data && !error && <CardSkeleton />}

      {data && data.length === 0 && (
        <Empty
          icon="search"
          title="Пока ничего нет"
          text={
            readyFilter === "all"
              ? "Открытых встреч сейчас нет. Станьте первым, и другие смогут к вам присоединиться."
              : `Встреч в категории «${activityLabel(readyFilter)}» пока нет. Создайте свою или посмотрите другие категории.`
          }
          action={
            <div className="w-56">
              <Button href="/create">
                <Icon name="plus" size={18} /> Создать встречу
              </Button>
            </div>
          }
        />
      )}

      {data && data.length > 0 && (
        // key = filter: switching chips replays the staggered entrance for the new list
        <div key={readyFilter} className="space-y-3 px-5">
          {data.map((m, i) => (
            <MeetupCard key={m.id} meetup={m} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}
