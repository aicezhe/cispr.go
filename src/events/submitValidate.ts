// Validation of a user-submitted event. Pure: the same rules run for the bot and for the Mini App (server side).
import { addDays, parseDay, romeDate } from "./time.ts";
import { isActivityId, type ActivityId } from "./typeMap.ts";
import { CITIES, type City } from "./types.ts";

export const MAX_DAYS_AHEAD = 180;
export const LIMITS = { title: [3, 80], place: [2, 80], description: 300, link: 300, price: 1000 } as const;

export type Submission = {
  city: City;
  type: ActivityId;
  title: string;
  date: string; // YYYY-MM-DD, Rome
  time: string | null; // HH:MM
  place: string;
  price: { kind: "free" } | { kind: "amount"; amount: number } | null; // null = not given
  link: string | null; // https only
  description: string | null;
};
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

// Control characters (incl. newlines/tabs), zero-width and bidi marks become spaces; runs of whitespace collapse.
const CONTROL = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g;
export const cleanText = (s: string) => s.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
const HTML_TAG = /<\s*\/?\s*[a-z!][^>]*>/i;

function text(v: unknown, label: string, min: number, max: number): Checked<string> {
  if (typeof v !== "string") return fail(`${label}: нужен текст`);
  const t = cleanText(v);
  if (t.length < min) return fail(`${label}: минимум ${min} символа`);
  if (t.length > max) return fail(`${label}: максимум ${max} символов`);
  if (HTML_TAG.test(t)) return fail(`${label}: без HTML-тегов, пожалуйста`);
  return { ok: true, value: t };
}
const optional = (v: unknown) => v === undefined || v === null || (typeof v === "string" && cleanText(v) === "");

export const checkTitle = (v: unknown) => text(v, "Название", LIMITS.title[0], LIMITS.title[1]);
export const checkPlace = (v: unknown) => text(v, "Место", LIMITS.place[0], LIMITS.place[1]);

export function checkDescription(v: unknown): Checked<string | null> {
  if (optional(v)) return { ok: true, value: null };
  const r = text(v, "Описание", 1, LIMITS.description);
  return r.ok ? r : r;
}

export function checkLink(v: unknown): Checked<string | null> {
  if (optional(v)) return { ok: true, value: null };
  if (typeof v !== "string") return fail("Ссылка: нужен текст");
  const t = v.trim();
  if (t.length > LIMITS.link) return fail(`Ссылка: максимум ${LIMITS.link} символов`);
  if (CONTROL.test(t) || /\s/.test(t)) return fail("Ссылка: некорректные символы");
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return fail("Ссылка должна начинаться с https://");
  }
  if (u.protocol !== "https:" || !u.hostname.includes(".") || u.username || u.password) return fail("Ссылка должна начинаться с https:// и быть обычным адресом сайта");
  return { ok: true, value: u.href.length <= LIMITS.link ? u.href : t };
}

export function checkPrice(v: unknown): Checked<Submission["price"]> {
  if (optional(v)) return { ok: true, value: null };
  if (v === "free" || v === "бесплатно" || (typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "free")) return { ok: true, value: { kind: "free" } };
  let n: number | null = null;
  if (typeof v === "number") n = v;
  else if (typeof v === "string") {
    const t = cleanText(v).toLowerCase().replace(/€|eur|евро|euro/g, "").trim().replace(",", ".");
    if (/^(free|gratis|gratuito|бесплатно|даром)$/.test(t)) return { ok: true, value: { kind: "free" } };
    if (/^\d+(\.\d{1,2})?$/.test(t)) n = Number(t);
  } else if (typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "amount") n = (v as { amount?: unknown }).amount as number;
  if (typeof n !== "number" || !Number.isFinite(n)) return fail("Цена: число от 0 до 1000 или «бесплатно»");
  if (n < 0 || n > LIMITS.price) return fail(`Цена: от 0 до ${LIMITS.price}`);
  return { ok: true, value: n === 0 ? { kind: "free" } : { kind: "amount", amount: Math.round(n * 100) / 100 } };
}

export function checkDate(v: unknown, now: Date): Checked<string> {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return fail("Дата: формат ГГГГ-ММ-ДД");
  const d = parseDay(v);
  if (Number.isNaN(d.getTime()) || romeDate(d) !== v) return fail("Такой даты нет в календаре");
  const today = romeDate(now);
  if (v < today) return fail("Дата уже прошла");
  if (v > romeDate(addDays(now, MAX_DAYS_AHEAD))) return fail(`Дата: не позже чем через ${MAX_DAYS_AHEAD} дней`);
  return { ok: true, value: v };
}

export function checkTime(v: unknown): Checked<string | null> {
  if (optional(v)) return { ok: true, value: null };
  const m = typeof v === "string" ? v.trim().match(/^(\d{1,2})[:.](\d{2})$/) : null;
  if (!m || +m[1] > 23 || +m[2] > 59) return fail("Время: формат ЧЧ:ММ, например 19:30");
  return { ok: true, value: `${m[1].padStart(2, "0")}:${m[2]}` };
}

export function validateSubmission(raw: unknown, now: Date): Checked<Submission> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("Некорректные данные");
  const r = raw as Record<string, unknown>;
  if (!CITIES.includes(r.city as City)) return fail("Выберите город");
  if (!isActivityId(r.type)) return fail("Выберите тип события");
  const title = checkTitle(r.title);
  if (!title.ok) return title;
  const date = checkDate(r.date, now);
  if (!date.ok) return date;
  const time = checkTime(r.time);
  if (!time.ok) return time;
  const place = checkPlace(r.place);
  if (!place.ok) return place;
  const price = checkPrice(r.price);
  if (!price.ok) return price;
  const link = checkLink(r.link);
  if (!link.ok) return link;
  const description = checkDescription(r.description);
  if (!description.ok) return description;
  return { ok: true, value: { city: r.city as City, type: r.type, title: title.value, date: date.value, time: time.value, place: place.value, price: price.value, link: link.value, description: description.value } };
}
