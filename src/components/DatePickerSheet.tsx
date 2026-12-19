"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Button, Sheet } from "@/components/ui";
import { MONTHS, WEEKDAYS, canShift, dayState, monthGrid, parseKey, shiftMonth } from "@/lib/calendar";
import { romeTodayKey } from "@/lib/time";

// Calendar in a bottom sheet. The choice is a draft until "Готово"; "Отмена" (or closing the sheet) drops it.
export function DatePickerSheet({ open, value, onClose, onConfirm, maxDays }: { open: boolean; value: string | null; onClose: () => void; onConfirm: (k: string) => void; maxDays?: number }) {
  const [today] = useState(() => romeTodayKey());
  const start = parseKey(value ?? today);
  const [view, setView] = useState({ y: start.y, m: start.m });
  const [draft, setDraft] = useState<string | null>(value);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    // each opening starts from the confirmed value
    setWasOpen(open);
    if (open) {
      const s = parseKey(value ?? today);
      setView({ y: s.y, m: s.m });
      setDraft(value);
    }
  }

  const go = (delta: number) => canShift(view.y, view.m, delta, today, maxDays) && setView(shiftMonth(view.y, view.m, delta));
  const arrow = "press flex h-10 w-10 items-center justify-center rounded-full border border-line disabled:opacity-30";

  return (
    <Sheet open={open} onClose={onClose} title="Выберите дату">
      <div className="mt-3">
        <div className="mb-3 flex items-center justify-between">
          <button aria-label="Предыдущий месяц" onClick={() => go(-1)} disabled={!canShift(view.y, view.m, -1, today, maxDays)} className={arrow}>
            <Icon name="arrow" size={16} className="rotate-180" />
          </button>
          <p className="font-serif text-xl" aria-live="polite">
            {MONTHS[view.m - 1]} {view.y}
          </p>
          <button aria-label="Следующий месяц" onClick={() => go(1)} disabled={!canShift(view.y, view.m, 1, today, maxDays)} className={arrow}>
            <Icon name="arrow" size={16} />
          </button>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] uppercase tracking-wider text-muted">
          {WEEKDAYS.map((w) => (
            <span key={w} className="py-1">
              {w}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-1" role="grid">
          {monthGrid(view.y, view.m).map((k, i) => {
            if (!k) return <span key={i} />;
            const off = dayState(k, today, maxDays) !== "ok";
            const sel = k === draft;
            const isToday = k === today;
            return (
              <button
                key={k}
                data-day={k}
                disabled={off}
                aria-pressed={sel}
                aria-label={k}
                onClick={() => setDraft(k)}
                className={`press mx-auto flex h-10 w-10 items-center justify-center rounded-full text-sm ${
                  sel ? "bg-navy text-cream" : isToday ? "border border-gold text-navy" : "text-navy"
                } ${off ? "opacity-30" : ""}`}
              >
                {parseKey(k).d}
              </button>
            );
          })}
        </div>
        <div className="mt-5 flex gap-3">
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={() => draft && onConfirm(draft)} disabled={!draft}>
            Готово
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
