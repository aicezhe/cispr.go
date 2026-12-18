"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Place, SLOTS, activityLabel, formatWhen, peopleLabel } from "@/lib/data";
import { useApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Icon } from "@/components/Icon";
import { Button, Header, Skeleton } from "@/components/ui";

const TITLES = ["С кем планируете?", "Сколько человек в группе?", "Когда удобно?", "Где встретимся?"];
const MAX_FRIENDS = 5;
// Telegram usernames: 5–32 chars, letters/digits/underscore, must start with a letter.
const HANDLE = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

function Option({ selected, onClick, title, hint }: { selected: boolean; onClick: () => void; title: string; hint?: string }) {
  return (
    <button
      onClick={onClick}
      className={`press flex w-full items-center justify-between rounded-3xl border p-5 text-left ${
        selected ? "border-navy bg-cream" : "border-line bg-cream/60"
      }`}
    >
      <span>
        <span className="block font-serif text-lg">{title}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <span
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
          selected ? "border-navy bg-navy text-cream" : "border-line"
        }`}
      >
        {selected && <Icon name="check" size={14} className="draw" />}
      </span>
    </button>
  );
}

export default function Find() {
  const router = useRouter();
  const { criteria, setCriteria } = useStore();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<"fwd" | "back">("fwd"); // slide direction of the wizard step
  const [handle, setHandle] = useState("");
  const [error, setError] = useState("");

  // Places for this activity come from the database (null path = do not fetch yet).
  const placesApi = useApi<Place[]>(criteria.activity ? `/api/places?type=${criteria.activity}` : null);

  // If someone opens /find directly (no activity chosen), go back to the home screen.
  useEffect(() => {
    if (!criteria.activity) router.replace("/");
  }, [criteria.activity, router]);
  if (!criteria.activity) return null;

  const { company, companions, people, venue, customPlace } = criteria;
  const party = 1 + (company === "group" ? companions.length : 0);
  const minPeople = Math.max(2, party);
  const venues = placesApi.data ?? [];

  const addHandle = () => {
    const h = handle.trim().replace(/^@/, "").replace(/^(https?:\/\/)?t\.me\//, "");
    if (!HANDLE.test(h)) return setError("Введите ник Telegram, например @anna_parma");
    if (companions.some((c) => c.toLowerCase() === h.toLowerCase())) return setError("Этот аккаунт уже добавлен");
    setCriteria({ companions: [...companions, h] });
    setHandle("");
    setError("");
  };

  // Can the user move on from the current step?
  const canNext =
    (step === 0 && (company === "solo" || companions.length > 0)) ||
    step === 1 ||
    step === 2 ||
    (step === 3 && (venue !== "custom" || customPlace.trim().length > 1));

  const last = step === TITLES.length - 1;
  const back = () => {
    if (step === 0) return router.back();
    setDir("back");
    setStep(step - 1);
  };
  const next = () => {
    if (last) return router.push("/results");
    // Entering the size step: make sure the number is not smaller than the party already formed.
    if (step === 0 && people !== null && people < minPeople) setCriteria({ people: minPeople });
    setDir("fwd");
    setStep(step + 1);
  };

  return (
    <div className="flex flex-1 flex-col">
      <Header title={activityLabel(criteria.activity)} onBack={back} />

      {/* progress: thin bars, gold when reached */}
      <div className="flex gap-2 px-5">
        {TITLES.map((_, i) => (
          <span key={i} className="h-[2px] flex-1 overflow-hidden rounded-full bg-line">
            <span className="progress-fill block h-full w-full bg-gold" style={{ transform: `scaleX(${i <= step ? 1 : 0})` }} />
          </span>
        ))}
      </div>

      {/* key={step} re-mounts this block, replaying the slide-in animation per step */}
      <div key={step} className={`${dir === "fwd" ? "step-fwd" : "step-back"} flex-1 px-5 pb-6 pt-8`}>
        <p className="mb-1 text-xs uppercase tracking-[0.14em] text-gold">
          Шаг {step + 1} из {TITLES.length}
        </p>
        <h2 className="mb-6 font-serif text-3xl">{TITLES[step]}</h2>

        {/* 1. Alone or already with someone (+ Telegram accounts) */}
        {step === 0 && (
          <div className="space-y-3">
            <Option
              selected={company === "solo"}
              onClick={() => setCriteria({ company: "solo" })}
              title="Пока никого"
              hint="Познакомлюсь с новыми людьми"
            />
            <Option
              selected={company === "group"}
              onClick={() => setCriteria({ company: "group" })}
              title="Уже есть компания"
              hint="Отметьте друзей по Telegram, мы найдём места на всех"
            />

            {company === "group" && (
              <div className="step-in rounded-3xl border border-line bg-cream p-5">
                <p className="mb-3 text-[11px] uppercase tracking-wider text-muted">Аккаунты в Telegram</p>
                <div className="flex gap-2">
                  <div className="flex h-11 flex-1 items-center rounded-full border border-line bg-page px-4 focus-within:border-navy">
                    <span className="text-gold">@</span>
                    <input
                      value={handle}
                      onChange={(e) => {
                        setHandle(e.target.value);
                        setError("");
                      }}
                      onKeyDown={(e) => e.key === "Enter" && addHandle()}
                      placeholder="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      className="ml-1 w-full bg-transparent text-sm outline-none placeholder:text-muted"
                    />
                  </div>
                  <button
                    onClick={addHandle}
                    disabled={!handle.trim() || companions.length >= MAX_FRIENDS}
                    aria-label="Добавить"
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-navy text-cream press disabled:opacity-30"
                  >
                    <Icon name="plus" size={18} />
                  </button>
                </div>
                {error && <p className="mt-2 text-xs text-gold">{error}</p>}
                {companions.length > 0 && (
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {companions.map((c) => (
                      <li key={c} className="flex items-center gap-1.5 rounded-full border border-navy py-1.5 pl-3.5 pr-2 text-sm">
                        @{c}
                        <button
                          onClick={() => setCriteria({ companions: companions.filter((x) => x !== c) })}
                          aria-label={`Убрать @${c}`}
                          className="flex h-5 w-5 items-center justify-center rounded-full text-muted active:bg-navy/10"
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-muted">
                  {companions.length === 0 ? "Добавьте хотя бы одного человека." : `Вы + ${companions.length} из Telegram. Им придёт приглашение в группу.`}
                </p>
              </div>
            )}
          </div>
        )}

        {/* 2. Group size as a stepper */}
        {step === 1 && (
          <div>
            <div className={`flex items-center justify-center gap-8 rounded-3xl border border-line bg-cream py-10 transition-opacity ${people === null ? "opacity-40" : ""}`}>
              <button
                onClick={() => setCriteria({ people: Math.max(minPeople, (people ?? 4) - 1) })}
                disabled={people === null || people <= minPeople}
                aria-label="Меньше"
                className="flex h-12 w-12 items-center justify-center rounded-full border border-navy text-2xl leading-none press disabled:opacity-30"
              >
                −
              </button>
              <div className="w-24 text-center">
                <p className="font-serif text-6xl">{people ?? "–"}</p>
                <p className="text-xs text-muted">{people === null ? "любой размер" : peopleLabel(people).split(" ")[1]}</p>
              </div>
              <button
                onClick={() => setCriteria({ people: Math.min(12, (people ?? 4) + 1) })}
                disabled={people === null || people >= 12}
                aria-label="Больше"
                className="flex h-12 w-12 items-center justify-center rounded-full border border-navy text-2xl leading-none press disabled:opacity-30"
              >
                +
              </button>
            </div>
            <p className="mt-3 text-center text-xs text-muted">
              {party > 1 ? `Считая вас и ${party - 1} из Telegram. Остальных найдём.` : "Считая вас."}
            </p>
            <div className="mt-6">
              <Option
                selected={people === null}
                onClick={() => setCriteria({ people: people === null ? Math.max(minPeople, 4) : null })}
                title="Не важно"
                hint="Покажем группы любого размера"
              />
            </div>
          </div>
        )}

        {/* 3. Time */}
        {step === 2 && (
          <div className="space-y-3">
            {SLOTS.map((s) => (
              <Option key={s.id} selected={criteria.slot === s.id} onClick={() => setCriteria({ slot: s.id })} title={s.label} />
            ))}
          </div>
        )}

        {/* 4. Place: a list that depends on the activity, plus "own place" */}
        {step === 3 && (
          <div className="space-y-3">
            <Option selected={venue === "any"} onClick={() => setCriteria({ venue: "any" })} title="Любое место" hint="Подойдёт любое из предложенных" />
            {placesApi.loading && !placesApi.data && (
              <>
                <Skeleton className="h-[72px] rounded-3xl" />
                <Skeleton className="h-[72px] rounded-3xl" />
              </>
            )}
            {venues.map((v) => (
              <Option
                key={v.id}
                selected={venue === v.id}
                onClick={() => setCriteria({ venue: v.id })}
                title={v.name}
                hint={v.startsAt ? formatWhen(v.startsAt) : (v.address ?? undefined)}
              />
            ))}
            <Option selected={venue === "custom"} onClick={() => setCriteria({ venue: "custom" })} title="Своё место" hint="Предложите, где встретиться" />
            {venue === "custom" && (
              <input
                autoFocus
                value={customPlace}
                onChange={(e) => setCriteria({ customPlace: e.target.value })}
                placeholder="Например: кафе у Пьяцца Гарибальди"
                className="step-in h-13 w-full rounded-full border border-navy bg-cream px-5 text-sm outline-none placeholder:text-muted"
                style={{ height: 52 }}
              />
            )}
          </div>
        )}
      </div>

      <div className="sticky bottom-0 bg-page px-5 pb-6 pt-3">
        <Button onClick={next} disabled={!canNext}>
          {last ? "Показать встречи" : "Далее"} <Icon name="arrow" size={18} />
        </Button>
      </div>
    </div>
  );
}
