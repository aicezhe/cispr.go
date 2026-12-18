"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Place, activityLabel, formatWhen, partySize, peopleLabel } from "@/lib/data";
import { ApiError, api, useApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import { defaultLocal, romeLocalToIso } from "@/lib/time";
import { haptic } from "@/lib/telegram";
import { Icon } from "@/components/Icon";
import { Button, Header, Skeleton } from "@/components/ui";

const inputCls = "w-full rounded-2xl border border-line bg-cream px-4 text-sm outline-none placeholder:text-muted focus:border-navy";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">{label}</span>
      {children}
    </label>
  );
}

// Create a meetup. Place, group size and friends are pre-filled from the search wizard.
export default function Create() {
  const router = useRouter();
  const { criteria, refreshMine, showToast } = useStore();
  const placesApi = useApi<Place[]>(criteria.activity ? `/api/places?type=${criteria.activity}` : null);

  const party = partySize(criteria);
  const friends = criteria.company === "group" ? criteria.companions : [];
  const [placeId, setPlaceId] = useState(criteria.venue === "any" || criteria.venue === "custom" ? "" : criteria.venue);
  const [custom, setCustom] = useState(criteria.venue === "custom");
  const [customPlace, setCustomPlace] = useState(criteria.customPlace);
  const [when, setWhen] = useState(defaultLocal());
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [max, setMax] = useState(Math.max(2, party, criteria.people ?? 4));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!criteria.activity) router.replace("/");
  }, [criteria.activity, router]);
  if (!criteria.activity) return null;
  const activity = criteria.activity;

  const iso = romeLocalToIso(when);
  const ready = !!iso && (custom ? customPlace.trim().length > 1 : !!placeId);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { id } = await api<{ id: string }>("/api/meetups", {
        body: {
          activityType: activity,
          placeId: custom ? null : placeId,
          customPlace: custom ? customPlace.trim() : null,
          scheduledAt: iso,
          title: title.trim() || null,
          description: description.trim() || null,
          minPeople: 2,
          maxPeople: max,
          invites: friends,
        },
      });
      haptic("success");
      showToast("Встреча создана");
      await refreshMine();
      router.replace(`/meetup/${id}`);
    } catch (e) {
      haptic("error");
      setError(e instanceof ApiError ? e.message : "Не получилось создать встречу");
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <Header title={`Новая встреча · ${activityLabel(activity)}`} />
      <div className="flex-1 space-y-6 px-5 pb-6 pt-2">
        <Field label="Место">
          <div className="space-y-2">
            {placesApi.loading && !placesApi.data && <Skeleton className="h-12" />}
            {(placesApi.data ?? []).map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  setPlaceId(p.id);
                  setCustom(false);
                }}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm transition ${
                  !custom && placeId === p.id ? "border-navy bg-cream" : "border-line bg-cream/60"
                }`}
              >
                <span>
                  {p.name}
                  <span className="block text-xs text-muted">{p.startsAt ? formatWhen(p.startsAt) : p.address}</span>
                </span>
                {!custom && placeId === p.id && <Icon name="check" size={16} />}
              </button>
            ))}
            <button
              onClick={() => setCustom(true)}
              className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm transition ${
                custom ? "border-navy bg-cream" : "border-line bg-cream/60"
              }`}
            >
              Своё место {custom && <Icon name="check" size={16} />}
            </button>
            {custom && (
              <input
                autoFocus
                value={customPlace}
                onChange={(e) => setCustomPlace(e.target.value)}
                maxLength={120}
                placeholder="Название или адрес"
                className={`${inputCls} h-12`}
              />
            )}
          </div>
        </Field>

        <Field label="Когда (время Пармы)">
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={`${inputCls} h-12`} />
        </Field>

        <Field label="Название (необязательно)">
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Например: кофе и книги" className={`${inputCls} h-12`} />
        </Field>

        <Field label="Описание (необязательно)">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Что планируете, на что обратить внимание"
            className={`${inputCls} py-3`}
          />
        </Field>

        <Field label="Сколько человек нужно, включая вас">
          <div className="flex items-center justify-between rounded-2xl border border-line bg-cream px-4 py-2">
            <span className="font-serif text-xl">{peopleLabel(max)}</span>
            <span className="flex gap-3">
              <button onClick={() => setMax(Math.max(Math.max(2, party), max - 1))} disabled={max <= Math.max(2, party)} aria-label="Меньше" className="h-10 w-10 rounded-full border border-navy text-xl disabled:opacity-30">−</button>
              <button onClick={() => setMax(Math.min(30, max + 1))} disabled={max >= 30} aria-label="Больше" className="h-10 w-10 rounded-full border border-navy text-xl disabled:opacity-30">+</button>
            </span>
          </div>
        </Field>

        {friends.length > 0 && (
          <p className="rounded-2xl border border-dashed border-gold/60 p-4 text-sm text-muted">
            С вами приглашены: {friends.map((h) => "@" + h).join(", ")}. Они займут места в группе.
          </p>
        )}
        {error && <p className="text-sm text-gold">{error}</p>}
      </div>

      <div className="sticky bottom-0 bg-page px-5 pb-6 pt-3">
        <Button onClick={submit} disabled={!ready} busy={busy}>
          Создать встречу
        </Button>
      </div>
    </div>
  );
}
