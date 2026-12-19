"use client";

import { useState } from "react";
import { Button, Sheet } from "@/components/ui";

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

// Time in a bottom sheet: an hour grid and a minute grid (5-minute steps). Works the same in every Telegram client,
// unlike <input type="time">, which some desktop web views render as a hard-to-use field. The choice is a draft until "Готово".
export function TimePickerSheet({ open, value, onClose, onConfirm }: { open: boolean; value: string; onClose: () => void; onConfirm: (t: string) => void }) {
  const [hh, setHh] = useState<string | null>(value ? value.slice(0, 2) : null);
  const [mm, setMm] = useState<string | null>(value ? value.slice(3, 5) : null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setHh(value ? value.slice(0, 2) : null);
      setMm(value ? value.slice(3, 5) : null);
    }
  }
  const cell = (on: boolean) => `press flex h-11 items-center justify-center rounded-2xl border text-sm ${on ? "border-navy bg-navy text-cream" : "border-line bg-cream text-navy"}`;

  return (
    <Sheet open={open} onClose={onClose} title="Выберите время">
      <div className="mt-3">
        <p className="mb-2 text-[11px] uppercase tracking-wider text-muted">Час</p>
        <div className="grid grid-cols-6 gap-2" role="group" aria-label="Час">
          {HOURS.map((h) => (
            <button key={h} data-hour={h} aria-pressed={hh === h} onClick={() => setHh(h)} className={cell(hh === h)}>
              {h}
            </button>
          ))}
        </div>
        <p className="mb-2 mt-4 text-[11px] uppercase tracking-wider text-muted">Минуты</p>
        <div className="grid grid-cols-6 gap-2" role="group" aria-label="Минуты">
          {MINUTES.map((m) => (
            <button key={m} data-minute={m} aria-pressed={mm === m} onClick={() => setMm(m)} className={cell(mm === m)}>
              {m}
            </button>
          ))}
        </div>
        <div className="mt-5 flex gap-3">
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={() => hh && onConfirm(`${hh}:${mm ?? "00"}`)} disabled={!hh}>
            Готово
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
