import { isActivity, type ActivityId } from "@/lib/data";
import { HttpError } from "./http";

export function activity(v: unknown): ActivityId {
  if (!isActivity(v)) throw new HttpError(400, "Неизвестный тип занятия");
  return v;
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
