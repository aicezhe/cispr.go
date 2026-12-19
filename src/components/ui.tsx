"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, prefersReducedMotion } from "@/lib/motion";
import { useGoBack } from "@/lib/useBack";
import { Icon, IconName } from "./Icon";

// Small shared building blocks. Kept in one file because each is tiny.

type Who = { firstName: string; photoUrl?: string | null };

export function Avatar({ person, size = 36, ring = false }: { person: Who; size?: number; ring?: boolean }) {
  const [broken, setBroken] = useState(false);
  const dark = person.firstName.length % 2 === 0; // stable tone per name
  const base = `inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-serif ${ring ? "ring-2 ring-cream" : ""}`;
  if (person.photoUrl && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- remote Telegram photo, no need for the image optimizer
      <img
        src={person.photoUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className={`${base} object-cover`}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span className={`${base} ${dark ? "bg-navy text-cream" : "bg-[#E9E1CF] text-navy"}`} style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {person.firstName.charAt(0).toUpperCase() || "?"}
    </span>
  );
}

// Overlapping avatars. `extra` = friends invited by username (no profile yet), shown as "+N".
export function AvatarStack({ people, extra = 0, max = 4, size = 28 }: { people: Who[]; extra?: number; max?: number; size?: number }) {
  const shown = people.slice(0, max);
  const more = Math.max(0, people.length - max) + extra;
  return (
    <span className="flex items-center">
      {shown.map((p, i) => (
        <span key={i} style={{ marginLeft: i ? -size * 0.3 : 0 }}>
          <Avatar person={p} size={size} ring />
        </span>
      ))}
      {more > 0 && <span className="ml-1.5 text-xs text-muted">+{more}</span>}
    </span>
  );
}

export function Header({ title, back = true, right, onBack }: { title?: string; back?: boolean; right?: React.ReactNode; onBack?: () => void }) {
  const goBack = useGoBack();
  return (
    <header className="sticky top-0 z-10 flex h-14 items-center gap-2 bg-page px-4">
      {back ? (
        <button
          onClick={onBack ?? goBack}
          aria-label="Назад"
          className="-ml-1 flex h-10 w-10 items-center justify-center rounded-full text-navy active:bg-navy/5"
        >
          <Icon name="back" />
        </button>
      ) : (
        <span className="w-2" />
      )}
      <h1 className="flex-1 truncate font-serif text-lg">{title}</h1>
      {right}
    </header>
  );
}

// Big selectable row used by wizards (type, options).
export function Option({ selected, onClick, title, hint, icon }: { selected: boolean; onClick: () => void; title: string; hint?: string; icon?: IconName }) {
  return (
    <button
      onClick={onClick}
      className={`press flex w-full items-center gap-4 rounded-3xl border p-5 text-left ${selected ? "border-navy bg-cream" : "border-line bg-cream/60"}`}
    >
      {icon && (
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-gold/50 text-gold">
          <Icon name={icon} size={22} />
        </span>
      )}
      <span className="flex-1">
        <span className="block font-serif text-lg">{title}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${selected ? "border-navy bg-navy text-cream" : "border-line"}`}>
        {selected && <Icon name="check" size={14} className="draw" />}
      </span>
    </button>
  );
}

// Thin progress bars: one per step, the fill grows with scaleX (transform only).
export function WizardProgress({ steps, step }: { steps: number; step: number }) {
  return (
    <div className="flex gap-2 px-5">
      {Array.from({ length: steps }).map((_, i) => (
        <span key={i} className="h-[2px] flex-1 overflow-hidden rounded-full bg-line">
          <span className="progress-fill block h-full w-full bg-gold" style={{ transform: `scaleX(${i <= step ? 1 : 0})` }} />
        </span>
      ))}
    </div>
  );
}

// Filter chip.
export function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`press shrink-0 rounded-full border px-4 py-2 text-sm transition-colors ${active ? "border-navy bg-navy text-cream" : "border-line bg-cream text-navy"}`}
    >
      {children}
    </button>
  );
}

export function Pill({ children, tone = "line" }: { children: React.ReactNode; tone?: "line" | "gold" | "navy" }) {
  const cls = {
    line: "border-line text-muted",
    gold: "border-gold/60 text-gold",
    navy: "border-navy bg-navy text-cream",
  }[tone];
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] tracking-wide ${cls}`}>{children}</span>;
}

export function Button({
  children, onClick, href, variant = "primary", disabled, busy,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  href?: string;
  variant?: "primary" | "ghost";
  disabled?: boolean;
  busy?: boolean; // shows a spinner-less "working" state and blocks double taps
}) {
  const cls = `flex w-full items-center justify-center gap-2 rounded-full text-[15px] font-medium press ${
    variant === "primary" ? "bg-navy text-cream disabled:opacity-40" : "border border-navy text-navy active:bg-navy/5 disabled:opacity-40"
  }`;
  if (href)
    return (
      <Link href={href} className={cls} style={{ height: 52 }}>
        {children}
      </Link>
    );
  return (
    <button onClick={onClick} disabled={disabled || busy} className={cls} style={{ height: 52 }}>
      {busy ? <span className="dot">…</span> : children}
    </button>
  );
}

export function Empty({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <span className="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-gold/50 text-gold">
        <Icon name={icon} size={28} />
      </span>
      <h2 className="font-serif text-xl">{title}</h2>
      <p className="mb-6 mt-2 text-sm leading-relaxed text-muted">{text}</p>
      {action}
    </div>
  );
}

// Loading placeholder: a grey block that gently pulses.
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-2xl bg-line/70 ${className}`} />;
}

export function CardSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3 px-5" aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-3xl border border-line bg-cream p-5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-4 h-5 w-4/5" />
          <Skeleton className="mt-4 h-3 w-1/2" />
          <Skeleton className="mt-2 h-3 w-2/5" />
          <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
            <Skeleton className="h-7 w-24 rounded-full" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <span className="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-gold/50 text-gold">
        <Icon name="alert" size={28} />
      </span>
      <h2 className="font-serif text-xl">Не получилось загрузить</h2>
      <p className="mb-6 mt-2 text-sm leading-relaxed text-muted">{message}</p>
      {onRetry && (
        <div className="w-44">
          <Button variant="ghost" onClick={onRetry}>Повторить</Button>
        </div>
      )}
    </div>
  );
}

// Bottom sheet. It is rendered into #overlay-root (inside the phone column), so it never
// spills outside the app width on a desktop screen.
// Animation: backdrop fades, panel slides up (CSS, see .sheet-* in globals.css). It stays mounted for
// the exit duration so closing animates too. Dragging the panel down (or a quick flick) dismisses it.
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y0: number; t0: number; dy: number; active: boolean } | null>(null);

  if (open && !mounted) setMounted(true); // opening: mount immediately (allowed during render)
  useEffect(() => {
    if (open || !mounted) return;
    const t = setTimeout(() => setMounted(false), motion.duration.sheetOut);
    return () => clearTimeout(t);
  }, [open, mounted]);

  const root = mounted && typeof document !== "undefined" ? document.getElementById("overlay-root") : null;
  if (!root) return null;

  // Pointer events work for touch and mouse. Only transform is written, directly on the element (no re-render per frame).
  const down = (e: React.PointerEvent) => {
    if (!open || prefersReducedMotion()) return;
    drag.current = { id: e.pointerId, y0: e.clientY, t0: e.timeStamp, dy: 0, active: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !panel.current) return;
    d.dy = e.clientY - d.y0;
    if (!d.active) {
      if (Math.abs(d.dy) < 6) return;
      d.active = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      panel.current.style.transition = "none";
    }
    panel.current.style.transform = `translate3d(0, ${Math.max(0, d.dy)}px, 0)`;
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.active || !panel.current) return;
    const velocity = d.dy / Math.max(1, e.timeStamp - d.t0);
    const dismiss = d.dy > motion.sheet.dismissDistance || velocity > motion.sheet.dismissVelocity;
    // Hand control back to CSS: it transitions from the dragged position to either 0 (snap back) or 100% (closed).
    panel.current.style.transition = "";
    panel.current.style.transform = "";
    if (dismiss) onClose();
  };

  return createPortal(
    <div data-state={open ? "open" : "closed"} className="sheet pointer-events-auto absolute inset-0 z-40 flex items-end">
      <div className="sheet-backdrop absolute inset-0 bg-navy/40" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-label={title}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="sheet-panel relative w-full rounded-t-[32px] bg-cream px-5 pb-8 pt-3"
      >
        <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-line" />
        <h2 className="mb-1 font-serif text-2xl">{title}</h2>
        {children}
      </div>
    </div>,
    root,
  );
}
