"use client";

import { useState } from "react";
import { Button, Sheet } from "@/components/ui";

const VALID = /^([01]\d|2[0-3]):[0-5]\d$/;

// Keeps only digits and inserts the colon: "1930" → "19:30", "9" → "9", "930" → "93:0" is avoided by padding a lone leading digit > 2.
function format(raw: string): string {
  let d = raw.replace(/\D/g, "").slice(0, 4);
  if (d.length === 1 && Number(d) > 2) d = `0${d}`; // "9" → "09"
  if (d.length === 3 && Number(d.slice(0, 2)) > 23) d = `0${d}`.slice(0, 4); // "930" → "0930"
  return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}

// Time typed by hand in a fixed ЧЧ:ММ format. The value is a draft until "Готово", which is enabled only for a valid time.
export function TimePickerSheet({ open, value, onClose, onConfirm }: { open: boolean; value: string; onClose: () => void; onConfirm: (t: string) => void }) {
  const [t, setT] = useState(value);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setT(value);
  }
  const ok = VALID.test(t);

  return (
    <Sheet open={open} onClose={onClose} title="Время встречи">
      <div className="mt-3">
        <input
          value={t}
          onChange={(e) => setT(format(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && ok) onConfirm(t);
          }}
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          placeholder="19:30"
          aria-label="Время в формате ЧЧ:ММ"
          className="h-14 w-full rounded-2xl border border-line bg-cream px-4 text-center font-serif text-3xl text-navy outline-none focus:border-navy"
        />
        <p className="mt-2 text-center text-xs text-muted">Формат ЧЧ:ММ, 24 часа. Например 19:30</p>
        <div className="mt-6 flex gap-3">
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={() => onConfirm(t)} disabled={!ok}>
            Готово
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
