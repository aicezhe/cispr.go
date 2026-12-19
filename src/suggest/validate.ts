// Validation of what the author types in /suggest. Pure. Nothing here opens a link.
import { parsePrice } from "../events/price.ts";
import { addDays, parseDay, romeDate } from "../events/time.ts";
import { cleanText } from "../events/submitValidate.ts";
import type { Field } from "./schemas.ts";

export type Checked<T> = { ok: true; value: T; notice?: string } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

// ---- mentions: nobody is tagged anywhere. Any word with "@" (a @username, an e-mail) is removed.
export function stripMentions(s: string): { text: string; stripped: boolean } {
  const text = s.replace(/\S*@\S*/g, " ").replace(/\s+/g, " ").trim();
  return { text, stripped: text !== s.replace(/\s+/g, " ").trim() };
}
export const MENTION_NOTICE = "Упоминания (@…) убраны: тегать людей нельзя.";

// ---- links: https only, no shorteners, no tracking, at most 300 characters
export const MAX_LINK = 300;
export const SHORTENERS = [
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "cutt.ly", "rebrand.ly", "t.ly", "shorturl.at", "buff.ly", "lnkd.in", "tiny.cc", "rb.gy", "v.gd", "bl.ink", "s.id",
  "clck.ru", "vk.cc", "goo.su", "u.to", "amzn.to", "fb.me", "wa.me", "youtu.be", "maps.app.goo.gl", "g.co", "ift.tt", "dlvr.it", "trib.al", "short.io", "qr.ae", "po.st",
];
const TRACKING = /^(utm_.*|fbclid|gclid|gbraid|wbraid|yclid|ysclid|msclkid|mc_cid|mc_eid|igshid|igsh|_ga|_gl|srsltid|ref_src|ref|spm|mkt_tok|vero_id|oly_.*|dclid|twclid|ttclid|li_fat_id)$/i;
export function cleanLink(v: unknown): Checked<string | null> {
  if (v === undefined || v === null || (typeof v === "string" && !v.trim())) return { ok: true, value: null };
  if (typeof v !== "string") return fail("Ссылка: нужен текст");
  const t = v.trim();
  if (/^(javascript|data|vbscript|file):/i.test(t)) return fail("Такая ссылка не подходит. Нужна обычная https://…");
  if (t.length > MAX_LINK) return fail(`Ссылка: максимум ${MAX_LINK} символов`);
  if (/[\s\u0000-\u001F\u007F-\u009F]/.test(t)) return fail("Ссылка: некорректные символы");
  if (t.includes("@")) return fail("Ссылка: без @ (имён пользователей и почты)");
  let u: URL;
  try { u = new URL(t); } catch { return fail("Ссылка должна начинаться с https://"); }
  if (u.protocol !== "https:") return fail("Только https://… (http не принимаем)");
  if (!u.hostname.includes(".") || u.username || u.password || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.includes(":")) return fail("Нужен обычный адрес сайта");
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (SHORTENERS.some((s) => host === s || host.endsWith("." + s))) return fail("Сокращённые ссылки не принимаем: пришлите полную");
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = u.hash.length > 1 && /^#[\w-]+$/.test(u.hash) ? u.hash : "";
  const out = u.href.replace(/\?$/, "");
  return out.length > MAX_LINK ? fail(`Ссылка после очистки длиннее ${MAX_LINK} символов`) : { ok: true, value: out };
}

// ---- text
const HTML_TAG = /<\s*\/?\s*[a-z!][^>]*>/i;
export function checkText(v: unknown, label: string, min: number, max: number): Checked<string> {
  if (typeof v !== "string") return fail(`${label}: нужен текст`);
  const m = stripMentions(cleanText(v));
  if (m.text.length < min) return fail(m.stripped && !m.text ? `${label}: после удаления @-упоминаний ничего не осталось. ${MENTION_NOTICE}` : `${label}: минимум ${min} символа`);
  if (m.text.length > max) return fail(`${label}: максимум ${max} символов`);
  if (HTML_TAG.test(m.text)) return fail(`${label}: без HTML-тегов, пожалуйста`);
  return { ok: true, value: m.text, notice: m.stripped ? MENTION_NOTICE : undefined };
}

// ---- price, in the author's words: "12 €, льготный 8 €", "бесплатно", "от 10 евро"
export type UserPrice = { type: "free" | "paid"; from: number | null; to: number | null; reduced: number | null };
export function parseUserPrice(v: unknown): Checked<UserPrice> {
  const t = checkText(v, "Цена", 1, 120);
  if (!t.ok) return t;
  const it = t.value
    .replace(/бесплатн\p{L}*|даром|free|gratis|вход\s+свободный/giu, "ingresso libero")
    .replace(/льготн\p{L}*|студенческ\p{L}*|детск\p{L}*|reduced/giu, "ridotto")
    .replace(/полн\p{L}*|взросл\p{L}*|обычн\p{L}*/giu, "intero")
    .replace(/евро/giu, "€").replace(/\bот\b/giu, "da");
  const p = parsePrice(it);
  if (p.type === "free") return { ok: true, value: { type: "free", from: null, to: null, reduced: null }, notice: t.notice };
  if (p.type !== "paid" || p.from === null || !(p.from > 0) || p.from > 1000 || (p.to !== null && p.to > 1000)) return fail("Не понял цену. Примеры: «12 €», «12 €, льготный 8 €», «от 10 €», «бесплатно».");
  return { ok: true, value: { type: "paid", from: p.from, to: p.to, reduced: p.reduced ?? null }, notice: t.notice };
}

// ---- dates (the end of a temporary exhibition)
export function checkEndDate(v: unknown, now: Date): Checked<string> {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return fail("Дата: выберите день в календаре");
  const d = parseDay(v);
  if (Number.isNaN(d.getTime()) || romeDate(d) !== v) return fail("Такой даты нет в календаре");
  if (v < romeDate(now)) return fail("Эта дата уже прошла");
  if (v > romeDate(addDays(now, 730))) return fail("Дата: не дальше двух лет вперёд");
  return { ok: true, value: v };
}

/** One answer for one schema field: the cleaned value, or what is wrong. */
export function checkField(f: Field, raw: unknown, now: Date): Checked<unknown> {
  switch (f.kind) {
    case "text": return checkText(raw, f.label, f.min ?? 1, f.max ?? 300);
    case "link": return cleanLink(raw);
    case "price": return parseUserPrice(raw).ok ? { ok: true, value: typeof raw === "string" ? stripMentions(cleanText(raw)).text : raw, notice: (parseUserPrice(raw) as { notice?: string }).notice } : (parseUserPrice(raw) as Checked<never>);
    case "date": return checkEndDate(raw, now);
    case "enum": return f.options?.some((o) => o.v === raw) ? { ok: true, value: raw } : fail("Выберите вариант кнопкой");
    case "bool": return raw === true || raw === false ? { ok: true, value: raw } : fail("Выберите «Да» или «Нет»");
    case "multi": return Array.isArray(raw) && raw.length && raw.every((x) => f.options?.some((o) => o.v === x)) ? { ok: true, value: raw } : fail("Отметьте хотя бы один вариант");
  }
}
