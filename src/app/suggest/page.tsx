"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ACTIVITIES, type ActivityId } from "@/lib/data";
import { ApiError, api } from "@/lib/api";
import { dateLabel } from "@/lib/calendar";
import { haptic } from "@/lib/telegram";
import { useStore } from "@/lib/store";
import { Icon } from "@/components/Icon";
import { DatePickerSheet } from "@/components/DatePickerSheet";
import { Button, Chip, Header } from "@/components/ui";

const CITIES = [
  { id: "parma", label: "Парма" },
  { id: "milano", label: "Милан" },
  { id: "bologna", label: "Болонья" },
];
const MAX_DAYS = 180;
const inputCls = "w-full rounded-2xl border border-line bg-cream px-4 text-sm outline-none placeholder:text-muted focus:border-navy";

type Mine = { id: string; title: string; city: string; startAt: string; allDay: boolean; place: string; description: string | null; url: string | null; priceType: string; priceFrom: number | null };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">{label}</span>
      {children}
    </label>
  );
}

// "Предложить событие": the same fields and the same server-side rules as the bot's /suggest.
export default function Suggest() {
  const router = useRouter();
  const { showToast } = useStore();
  const [editId] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("edit")));
  const [city, setCity] = useState("parma");
  const [type, setType] = useState<ActivityId | null>(null);
  const [title, setTitle] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [place, setPlace] = useState("");
  const [priceMode, setPriceMode] = useState<"none" | "free" | "amount">("none");
  const [amount, setAmount] = useState("");
  const [link, setLink] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<null | "needs_review" | "ok">(null);

  // ?edit=<id>: load my event into the form (the type is not stored, so it has to be chosen again).
  useEffect(() => {
    const id = editId;
    if (!id) return;
    api<Mine[]>("/api/events/mine")
      .then((list) => {
        const e = list.find((x) => x.id === id);
        if (!e) return;
        setCity(e.city);
        setTitle(e.title);
        setPlace(e.place);
        setDescription(e.description ?? "");
        setLink(e.url ?? "");
        const d = new Date(e.startAt);
        const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
        const p = (t: string) => parts.find((x) => x.type === t)!.value;
        setDay(`${p("year")}-${p("month")}-${p("day")}`);
        setTime(e.allDay ? "" : `${p("hour")}:${p("minute")}`);
        setPriceMode(e.priceType === "free" ? "free" : e.priceType === "paid" && e.priceFrom !== null ? "amount" : "none");
        setAmount(e.priceFrom !== null ? String(e.priceFrom) : "");
      })
      .catch(() => {});
  }, [editId]);

  const ready = !!type && title.trim().length >= 3 && !!day && place.trim().length >= 2 && (priceMode !== "amount" || amount.trim() !== "");

  const send = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const body = {
        city, type, title, date: day, time: time || null, place,
        price: priceMode === "free" ? "free" : priceMode === "amount" ? amount.replace(",", ".") : null,
        link: link.trim() || null,
        description: description.trim() || null,
      };
      const r = await api<{ status: "needs_review" | "ok" }>(editId ? `/api/events/${editId}` : "/api/events/submit", { method: editId ? "PATCH" : "POST", body });
      haptic("success");
      showToast(r.status === "ok" ? "Событие опубликовано" : "Отправлено на проверку");
      setDone(r.status);
    } catch (e) {
      haptic("error");
      setError(e instanceof ApiError ? e.message : "Не получилось отправить событие");
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <div className="flex flex-1 flex-col">
        <Header title="Предложить событие" />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <Icon name="check" size={40} className="text-gold" />
          <h2 className="font-serif text-2xl">{done === "ok" ? "Опубликовано" : "Спасибо!"}</h2>
          <p className="text-sm text-muted">{done === "ok" ? "Событие уже в афише с пометкой «👥 от участников»." : "Модератор проверит событие. Мы напишем в Telegram, когда будет решение."}</p>
          <div className="w-56 space-y-2">
            <Button href="/my/events">Мои события</Button>
            <Button variant="ghost" onClick={() => router.replace("/my")}>Готово</Button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="flex flex-1 flex-col">
      <Header title={editId ? "Изменить событие" : "Предложить событие"} />
      <div className="flex-1 space-y-6 px-5 pb-28 pt-4">
        <div>
          <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">Город</span>
          <div className="flex flex-wrap gap-2">
            {CITIES.map((c) => (
              <Chip key={c.id} active={city === c.id} onClick={() => !editId && setCity(c.id)}>{c.label}</Chip>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">Тип события</span>
          <div className="flex flex-wrap gap-2">
            {ACTIVITIES.filter((a) => a.id !== "trip").map((a) => ( // a trip is a meetup, not an event for the afisha
              <Chip key={a.id} active={type === a.id} onClick={() => setType(a.id)}>{a.label}</Chip>
            ))}
          </div>
        </div>
        <Field label="Название">
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Например: Рождественский концерт" className={`${inputCls} h-12`} />
        </Field>
        <div>
          <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">Когда (время Пармы)</span>
          <button onClick={() => setCalendarOpen(true)} className={`press flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left ${day ? "border-navy bg-cream" : "border-line bg-cream/60"}`}>
            <span className="block font-serif text-lg">{day ? dateLabel(day) : "Выбрать дату"}</span>
            <Icon name="calendar" size={18} className="text-gold" />
          </button>
          <input type="time" aria-label="Время начала (необязательно)" value={time} onChange={(e) => setTime(e.target.value)} className={`${inputCls} mt-2 h-12`} />
          <p className="mt-1 text-xs text-muted">Время можно не указывать.</p>
        </div>
        <Field label="Место проведения">
          <input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={80} placeholder="Например: Teatro Regio, Circolo Arci" className={`${inputCls} h-12`} />
        </Field>
        <div>
          <span className="mb-2 block text-[11px] uppercase tracking-wider text-muted">Цена</span>
          <div className="flex flex-wrap gap-2">
            <Chip active={priceMode === "none"} onClick={() => setPriceMode("none")}>Не указана</Chip>
            <Chip active={priceMode === "free"} onClick={() => setPriceMode("free")}>Бесплатно</Chip>
            <Chip active={priceMode === "amount"} onClick={() => setPriceMode("amount")}>Указать, €</Chip>
          </div>
          {priceMode === "amount" && <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} maxLength={7} placeholder="12" className={`${inputCls} mt-2 h-12`} />}
        </div>
        <Field label="Ссылка (необязательно, https)">
          <input value={link} onChange={(e) => setLink(e.target.value)} maxLength={300} inputMode="url" placeholder="https://" className={`${inputCls} h-12`} />
        </Field>
        <Field label="Описание (необязательно)">
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} rows={3} placeholder="Коротко: что будет" className={`${inputCls} py-3`} />
        </Field>
        {error && <p role="alert" className="rounded-2xl bg-gold/10 px-4 py-3 text-sm text-navy">{error}</p>}
        <p className="text-xs text-muted">Событие появится в афише после проверки, с пометкой «👥 от участников». Не больше 3 событий в день.</p>
        <Button onClick={send} disabled={!ready} busy={busy}>{editId ? "Сохранить" : "Отправить на проверку"}</Button>
      </div>
      <DatePickerSheet open={calendarOpen} value={day} maxDays={MAX_DAYS} onClose={() => setCalendarOpen(false)} onConfirm={(k) => { setDay(k); setCalendarOpen(false); }} />
    </div>
  );
}
