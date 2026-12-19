"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Button, CardSkeleton, Empty, Header, Pill } from "@/components/ui";

type Mine = { id: string; title: string; startAt: string; allDay: boolean; place: string; status: string; statusLabel: string; note: string | null; upcoming: boolean };

const when = (e: Mine) =>
  new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Rome", day: "numeric", month: "long", ...(e.allDay ? {} : { hour: "2-digit", minute: "2-digit" }) }).format(new Date(e.startAt));

// "Мои события": what I suggested, with the moderation status; I can cancel an upcoming one or edit it.
export default function MyEvents() {
  const { showToast } = useStore();
  const [list, setList] = useState<Mine[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api<Mine[]>("/api/events/mine").then(setList).catch(() => setList([])), []);
  useEffect(() => void load(), [load]);

  const cancel = async (id: string) => {
    setBusy(id);
    try {
      await api(`/api/events/${id}/cancel`, { method: "POST", body: {} });
      showToast("Событие отменено");
      await load();
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : "Не получилось отменить");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="pb-28">
      <Header title="Мои события" />
      <div className="space-y-3 px-5 pt-2">
        {list === null ? (
          <CardSkeleton count={2} />
        ) : list.length === 0 ? (
          <Empty icon="calendar" title="Пока пусто" text="Предложите событие для афиши, и оно появится здесь." action={<div className="w-56"><Button href="/suggest">Предложить событие</Button></div>} />
        ) : (
          list.map((e) => (
            <div key={e.id} className="rounded-3xl border border-line bg-cream p-5">
              <div className="mb-1 flex items-start justify-between gap-2">
                <h3 className="font-serif text-lg">{e.title}</h3>
                <Pill tone={e.status === "ok" ? "navy" : "line"}>{e.statusLabel}</Pill>
              </div>
              <p className="text-sm text-muted">{when(e)}</p>
              <p className="text-sm text-muted">Место: {e.place}</p>
              {e.status === "ok" && <p className="mt-1 text-xs text-gold">👥 от участников</p>}
              {e.status === "rejected" && e.note && <p className="mt-2 text-sm">Причина: {e.note}</p>}
              {e.upcoming && (e.status === "ok" || e.status === "needs_review") && (
                <div className="mt-3 flex gap-2">
                  <Button variant="ghost" href={`/suggest?edit=${e.id}`}>Изменить</Button>
                  <Button variant="ghost" onClick={() => void cancel(e.id)} busy={busy === e.id}>Отменить</Button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
