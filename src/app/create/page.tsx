"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { ACTIVITIES, ActivityId, activityLabel, formatWhen, peopleLabel } from "@/lib/data";
import { ApiError, api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { MAX_PLACE_LENGTH, cleanPlace, dateLabel, dayToIso } from "@/lib/calendar";
import { haptic } from "@/lib/telegram";
import { markReplace } from "@/lib/nav";
import { useBackHandler } from "@/lib/useBack";
import { Icon } from "@/components/Icon";
import { DatePickerSheet } from "@/components/DatePickerSheet";
import { TimePickerSheet } from "@/components/TimePickerSheet";
import { Button, Header, Option, WizardProgress } from "@/components/ui";

const TITLES = ["Чем займёмся", "Детали встречи", "Всё верно?"];
const inputCls = "w-full rounded-2xl border border-line bg-cream px-4 text-sm outline-none placeholder:text-muted focus:border-navy";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">{label}</span>
      {children}
    </label>
  );
}

function Stepper({ value, onChange, min, max }: { value: number; onChange: (n: number) => void; min: number; max: number }) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-line bg-cream px-4 py-2">
      <span className="font-serif text-xl">{peopleLabel(value)}</span>
      <span className="flex gap-3">
        <button onClick={() => onChange(value - 1)} disabled={value <= min} aria-label="Меньше" className="press h-10 w-10 rounded-full border border-navy text-xl disabled:opacity-30">−</button>
        <button onClick={() => onChange(value + 1)} disabled={value >= max} aria-label="Больше" className="press h-10 w-10 rounded-full border border-navy text-xl disabled:opacity-30">+</button>
      </span>
    </div>
  );
}

// Create a meetup in three steps: type -> settings -> review and publish.
export default function Create() {
  const router = useRouter();
  const { refreshMine, showToast } = useStore();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const [activity, setActivity] = useState<ActivityId | null>(null);
  const [place, setPlace] = useState("");
  const [day, setDay] = useState<string | null>(null); // "YYYY-MM-DD", nothing is preselected
  const [time, setTime] = useState(""); // "HH:MM", a meetup needs a start time
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [people, setPeople] = useState(4); // total, including the organizer
  const [timeOpen, setTimeOpen] = useState(false);
  const [openedAt] = useState(() => Date.now()); // "future" is judged against when the form was opened; the server checks again
  const [inviteAfter, setInviteAfter] = useState(true);
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const placeName = cleanPlace(place);
  const iso = day && time ? dayToIso(day, time) : null; // the time is read as Rome time
  const inFuture = !!iso && new Date(iso).getTime() > openedAt + 5 * 60_000;
  const placeOk = placeName.length > 1; // the server needs a place to create a meetup (see report)
  const canNext = (step === 0 && !!activity) || (step === 1 && placeOk && inFuture) || step === 2;
  const last = step === TITLES.length - 1;
  // Why «Далее» is disabled, in words (a silently dead button looks like a bug)
  const missing =
    step === 0 && !activity ? "Выберите, чем займёмся."
    : step === 1 && !placeOk ? "Укажите место встречи (минимум 2 символа)."
    : step === 1 && !day ? "Выберите дату."
    : step === 1 && !time ? "Укажите время."
    : step === 1 && !inFuture ? "Выберите время в будущем: не раньше чем через 5 минут."
    : "";

  const goBackStep = useCallback(() => {
    setDir("back");
    setStep((s) => s - 1);
  }, []);
  // On step 2 and 3 the header arrow and Telegram's BackButton step back inside the wizard; on step 1 they leave it.
  // The calendar sheet is closed first; only then does "back" step back.
  const closeCalendar = useCallback(() => setCalendarOpen(false), []);
  const closeTime = useCallback(() => setTimeOpen(false), []);
  useBackHandler(calendarOpen ? closeCalendar : timeOpen ? closeTime : step > 0 && !busy ? goBackStep : null);

  const pickType = (id: ActivityId) => {
    if (id !== activity) setActivity(id);
  };

  const next = () => {
    if (!last) {
      setDir("fwd");
      setStep(step + 1);
    } else void submit();
  };

  const submit = async () => {
    if (!activity || !iso) return;
    setBusy(true);
    setError("");
    try {
      const { id } = await api<{ id: string }>("/api/meetups", {
        body: {
          activityType: activity,
          placeId: null,
          customPlace: placeName,
          scheduledAt: iso,
          title: title.trim() || null,
          description: description.trim() || null,
          minPeople: 2, // the number the organizer names is the limit; a meetup can go ahead with two
          maxPeople: people,
          isPrivate,
        },
      });
      haptic("success");
      showToast("Встреча опубликована");
      await refreshMine();
      markReplace(`/meetups/${id}`);
      router.replace(`/meetups/${id}${inviteAfter ? "?invite=1" : ""}`);
    } catch (e) {
      haptic("error");
      setError(e instanceof ApiError ? e.message : "Не получилось создать встречу");
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <Header title="Новая встреча" />
      <WizardProgress steps={TITLES.length} step={step} />

      <div key={step} className={`${dir === "fwd" ? "step-fwd" : "step-back"} flex-1 px-5 pb-6 pt-8`}>
        <p className="mb-1 text-xs uppercase tracking-[0.14em] text-gold">
          Шаг {step + 1} из {TITLES.length}
        </p>
        <h2 className="mb-6 font-serif text-3xl">{TITLES[step]}</h2>

        {/* 1. Type */}
        {step === 0 && (
          <div className="space-y-3">
            {ACTIVITIES.map((a) => (
              <Option key={a.id} selected={activity === a.id} onClick={() => pickType(a.id)} title={a.label} hint={a.hint} icon={a.id} />
            ))}
          </div>
        )}

        {/* 2. Settings */}
        {step === 1 && activity && (
          <div className="space-y-6">
            <Field label={activity === "trip" ? "Куда едем (город)" : "Место встречи"}>
              <input
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                onFocus={(e) => {
                  // keep the field in view above the iOS keyboard; no autofocus, so the keyboard never pops over the animation
                  const el = e.currentTarget;
                  setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 300);
                }}
                maxLength={MAX_PLACE_LENGTH}
                enterKeyHint="done"
                placeholder={activity === "trip" ? "Например: Болонья, Верона, Флоренция" : "Например: у входа в парк Дучи, кафе Pascucci"}
                className={`${inputCls} h-12`}
              />
            </Field>

            <div>
              <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">Когда (время Пармы)</span>
              <button
                onClick={() => setCalendarOpen(true)}
                className={`press flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left ${day ? "border-navy bg-cream" : "border-line bg-cream/60"}`}
              >
                <span>
                  <span className="block font-serif text-lg">{day ? dateLabel(day) : "Выбрать дату"}</span>
                  {!day && <span className="block text-xs text-muted">Откроется календарь</span>}
                </span>
                {day ? <Icon name="check" size={16} /> : <Icon name="calendar" size={18} className="text-gold" />}
              </button>
              <button
                onClick={() => setTimeOpen(true)}
                className={`press mt-2 flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left ${time ? "border-navy bg-cream" : "border-line bg-cream/60"}`}
              >
                <span className="block font-serif text-lg">{time || "Выбрать время"}</span>
                {time ? <Icon name="check" size={16} /> : <Icon name="clock" size={18} className="text-gold" />}
              </button>
              {day && time && !inFuture && <p className="mt-2 text-xs text-gold">Выберите время в будущем.</p>}
            </div>

            <Field label="Сколько человек, включая вас">
              <Stepper value={people} onChange={setPeople} min={2} max={30} />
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
          </div>
        )}

        {/* 3. Review and publish */}
        {step === 2 && activity && (
          <div className="space-y-5">
            <div className="divide-y divide-line rounded-3xl border border-line bg-cream">
              <ReviewRow icon={activity} label="Тип" value={activityLabel(activity)} />
              <ReviewRow icon="pin" label={activity === "trip" ? "Куда едем" : "Место встречи"} value={placeName} />
              <ReviewRow icon="clock" label="Когда" value={iso ? formatWhen(iso) : ""} />
              <ReviewRow icon="users" label="Группа" value={peopleLabel(people)} />
              {title.trim() && <ReviewRow icon="calendar" label="Название" value={title.trim()} />}
              <ReviewRow icon="users" label="Видимость" value={isPrivate ? "Приватная" : "Открытая"} />
            </div>
            {description.trim() && <p className="whitespace-pre-line text-sm leading-relaxed text-muted">{description.trim()}</p>}

            <button
              role="switch"
              aria-checked={isPrivate}
              onClick={() => setIsPrivate(!isPrivate)}
              className="press flex w-full items-center justify-between gap-4 rounded-3xl border border-line bg-cream p-5 text-left"
            >
              <span>
                <span className="block font-serif text-lg">Приватная встреча</span>
                <span className="block text-xs leading-relaxed text-muted">
                  {isPrivate ? "Её не будет в общем списке: придут только те, кого вы пригласите" : "Выключено: встречу увидят все в «Готовых встречах»"}
                </span>
              </span>
              <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${isPrivate ? "bg-navy" : "bg-line"}`}>
                <span className="absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-cream shadow transition-transform" style={{ transform: `translateX(${isPrivate ? 20 : 0}px)` }} />
              </span>
            </button>

            {/* Invitations need the meetup to exist (the link contains its id), so they open right after publishing. */}
            <button
              role="switch"
              aria-checked={inviteAfter}
              onClick={() => setInviteAfter(!inviteAfter)}
              className="press flex w-full items-center justify-between gap-4 rounded-3xl border border-line bg-cream p-5 text-left"
            >
              <span>
                <span className="block font-serif text-lg">Пригласить друзей</span>
                <span className="block text-xs leading-relaxed text-muted">После публикации откроется выбор друзей в Telegram</span>
              </span>
              <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${inviteAfter ? "bg-navy" : "bg-line"}`}>
                <span className="absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-cream shadow transition-transform" style={{ transform: `translateX(${inviteAfter ? 20 : 0}px)` }} />
              </span>
            </button>

            {error && <p className="text-sm text-gold">{error}</p>}
          </div>
        )}
      </div>

      <DatePickerSheet
        open={calendarOpen}
        value={day}
        onClose={closeCalendar}
        onConfirm={(k) => {
          setDay(k);
          setCalendarOpen(false);
        }}
      />

      <TimePickerSheet
        open={timeOpen}
        value={time}
        onClose={closeTime}
        onConfirm={(t) => {
          setTime(t);
          setTimeOpen(false);
        }}
      />

      <div className="sticky bottom-0 bg-page px-5 pb-6 pt-3">
        {missing && <p className="mb-2 text-center text-xs text-gold" role="status">{missing}</p>}
        <Button onClick={next} disabled={!canNext} busy={busy}>
          {last ? "Опубликовать" : "Далее"} {!last && <Icon name="arrow" size={18} />}
        </Button>
      </div>
    </div>
  );
}

function ReviewRow({ icon, label, value }: { icon: React.ComponentProps<typeof Icon>["name"]; label: string; value: string }) {
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <Icon name={icon} className="shrink-0 text-gold" />
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-muted">{label}</p>
        <p className="text-sm">{value}</p>
      </div>
    </div>
  );
}
