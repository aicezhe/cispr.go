"use client";

import { useState } from "react";
import { Button, Sheet } from "@/components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
const QUICK = ["12:00", "13:00", "15:00", "17:00", "18:00", "19:00", "20:00", "21:00"]; // the usual meetup times: one tap
const DEFAULT = "19:00"; // preselected, so «Готово» is always one tap away
const MIN_STEP = 5;

// Time in a bottom sheet: a big readout, one-tap chips for typical times, and ± steppers (hour ±1, minutes ±5, both wrap around).
// Plain buttons work the same in every Telegram client, unlike <input type="time">, which some desktop web views render badly.
// The choice is a draft until "Готово".
export function TimePickerSheet({ open, value, onClose, onConfirm }: { open: boolean; value: string; onClose: () => void; onConfirm: (t: string) => void }) {
  const [t, setT] = useState(value || DEFAULT);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setT(value || DEFAULT);
  }
  const hh = Number(t.slice(0, 2));
  const mm = Number(t.slice(3, 5));
  const set = (h: number, m: number) => setT(`${pad(((h % 24) + 24) % 24)}:${pad(((m % 60) + 60) % 60)}`);
  const step = "press flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-cream text-xl text-navy";
  const chip = (on: boolean) => `press flex h-10 items-center justify-center rounded-2xl border text-sm ${on ? "border-navy bg-navy text-cream" : "border-line bg-cream text-navy"}`;

  const stepper = (label: string, text: string, dec: () => void, inc: () => void) => (
    <div className="flex flex-1 flex-col items-center gap-2" role="group" aria-label={label}>
      <p className="text-[11px] uppercase tracking-wider text-muted">{label}</p>
      <div className="flex items-center gap-3">
        <button aria-label={`${label}: меньше`} onClick={dec} className={step}>
          −
        </button>
        <span className="w-10 text-center text-2xl text-navy">{text}</span>
        <button aria-label={`${label}: больше`} onClick={inc} className={step}>
          +
        </button>
      </div>
    </div>
  );

  return (
    <Sheet open={open} onClose={onClose} title="Выберите время">
      <div className="mt-3">
        <p className="text-center font-serif text-5xl text-navy" aria-live="polite">
          {t}
        </p>
        <div className="mt-4 grid grid-cols-4 gap-2" role="group" aria-label="Популярное время">
          {QUICK.map((q) => (
            <button key={q} aria-pressed={t === q} onClick={() => setT(q)} className={chip(t === q)}>
              {q}
            </button>
          ))}
        </div>
        <div className="mt-5 flex gap-4">
          {stepper("Час", pad(hh), () => set(hh - 1, mm), () => set(hh + 1, mm))}
          {stepper("Минуты", pad(mm), () => set(hh, mm - MIN_STEP), () => set(hh, mm + MIN_STEP))}
        </div>
        <div className="mt-6 flex gap-3">
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={() => onConfirm(t)}>Готово</Button>
        </div>
      </div>
    </Sheet>
  );
}
