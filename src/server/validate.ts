import { isActivity, type ActivityId } from "@/lib/data";
import { HttpError } from "./http";

const HANDLE = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

export function activity(v: unknown): ActivityId {
  if (!isActivity(v)) throw new HttpError(400, "Неизвестный тип занятия");
  return v;
}

// "@Anna_Parma", "t.me/anna_parma" -> "Anna_Parma"; max 5, no duplicates.
export function invites(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 5) throw new HttpError(400, "Можно пригласить до 5 друзей");
  const out: string[] = [];
  for (const raw of v) {
    const h = String(raw).trim().replace(/^@/, "").replace(/^(https?:\/\/)?t\.me\//, "");
    if (!HANDLE.test(h)) throw new HttpError(400, `Некорректный ник Telegram: ${String(raw).slice(0, 40)}`);
    if (!out.some((x) => x.toLowerCase() === h.toLowerCase())) out.push(h);
  }
  return out;
}

export function text(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new HttpError(400, "Некорректный текст");
  const t = v.trim();
  if (t.length > max) throw new HttpError(400, `Слишком длинный текст (максимум ${max})`);
  return t || null;
}

export function int(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${what}: от ${min} до ${max}`);
  return v;
}
