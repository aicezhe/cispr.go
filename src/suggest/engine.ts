// The /suggest flow as a pure state machine over a Draft, driven by the schema in schemas.ts.
// Steps: city -> type -> the schema's fields (common head, the type's own, common tail) -> preview.
// Every screen has [Назад] and [Отмена]; enum/bool fields are buttons, text/price/link fields are free text, optional ones have [Пропустить].
// Callback data is always short ("sg:o:3", "sg:e:price_tier"): far below Telegram's 64 bytes.
import type { Button } from "../events/tg.ts";
import { esc } from "../events/format.ts";
import { parseKey } from "../lib/calendar.ts";
import { calendarRows } from "../events/flow.ts";
import { CITIES, type City } from "../events/types.ts";
import { COMMON_HEAD, COMMON_TAIL, SCHEMAS, SUGGEST_TYPES, isSuggestType, resolveField, type Field, type SuggestType } from "./schemas.ts";
import { checkField } from "./validate.ts";

export type Draft = { step: string; data: Record<string, unknown>; trail: string[]; editing: boolean; nudged: boolean; cal: string | null };
export const CITY_RU: Record<City, string> = { parma: "Парма", milano: "Милан", bologna: "Болонья" };
export const CAL_DAYS = 730;

export const newDraft = (city: City | null): Draft => (city ? { step: "type", data: { city }, trail: ["city"], editing: false, nudged: false, cal: null } : { step: "city", data: {}, trail: [], editing: false, nudged: false, cal: null });

const applies = (f: Field, data: Record<string, unknown>) => !f.when || f.when.in.includes(String(data[f.when.field]));
/** The fields asked for this draft's type, in order. Before a type is chosen: none. */
export function fieldList(data: Record<string, unknown>): Field[] {
  if (!isSuggestType(data.type)) return [];
  return [...COMMON_HEAD, ...SCHEMAS[data.type].fields, ...COMMON_TAIL].filter((f) => applies(f, data)).map((f) => resolveField(f, data));
}
export const stepIds = (data: Record<string, unknown>): string[] => ["city", "type", ...fieldList(data).map((f) => f.id), "preview"];
const has = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
/** The first required field of this draft that has no answer (after a kind change brought a new field in). */
export const firstMissing = (data: Record<string, unknown>): string | null => fieldList(data).find((f) => f.required && !has(data[f.id]))?.id ?? null;
export const fieldById = (data: Record<string, unknown>, id: string) => fieldList(data).find((f) => f.id === id) ?? null;

// ---- showing an answer
export function showValue(f: Field, v: unknown): string {
  if (!has(v) && v !== false) return "—";
  if (f.kind === "enum") return f.options?.find((o) => o.v === v)?.l ?? String(v);
  if (f.kind === "multi") return (v as string[]).map((x) => f.options?.find((o) => o.v === x)?.l ?? x).join(", ");
  if (f.kind === "bool") return v ? "да" : "нет";
  if (f.kind === "date") { const { y, m, d } = parseKey(String(v)); return `${d} ${["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"][m - 1]} ${y}`; }
  return String(v);
}

// ---- screens
const CANCEL: Button = { text: "Отмена", callback_data: "sg:x" };
const BACK: Button = { text: "‹ Назад", callback_data: "sg:b" };
const nav = (skip = false): Button[] => [BACK, ...(skip ? [{ text: "Пропустить", callback_data: "sg:s" }] : []), CANCEL];
const chunk = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

const calendar = (month: string, today: string): Button[][] => calendarRows(month, today, { month: "sg:cm:", day: "sg:cd:", noop: "sg:n" }, CAL_DAYS);

export type Screen = { text: string; buttons: Button[][] };
export function screen(d: Draft, today: string, notice?: string, previewHtml?: string): Screen {
  const ids = stepIds(d.data);
  const n = Math.max(1, ids.indexOf(d.step)) + (ids.indexOf(d.step) < 0 ? 0 : 1);
  const head = `<b>Предложить место</b> · шаг ${n} из ${ids.length}${notice ? `\n⚠️ ${esc(notice)}` : ""}\n\n`;
  if (d.step === "city") return { text: head + "В каком городе?", buttons: [CITIES.map((c) => ({ text: CITY_RU[c], callback_data: `sg:c:${c}` })), [BACK, CANCEL]] };
  if (d.step === "type") {
    const city = d.data.city as City;
    return { text: head + `Город: ${CITY_RU[city]}\nЧто вы предлагаете?`, buttons: [...chunk(SUGGEST_TYPES.map((t) => ({ text: t.label, callback_data: `sg:t:${t.id}` })), 2), [{ text: "Сменить город", callback_data: "sg:cc" }], [BACK, CANCEL]] };
  }
  if (d.step === "preview") {
    return {
      text: `${previewHtml ?? ""}\n\nПосле проверки модератором место появится в боте с пометкой «👥 от участников».`,
      buttons: [[{ text: "Отправить", callback_data: "sg:go" }, { text: "Изменить поле", callback_data: "sg:ed" }], [BACK, CANCEL]],
    };
  }
  if (d.step === "edit") {
    const fs = [{ id: "city", label: "Город" } as { id: string; label: string }, ...fieldList(d.data)];
    return { text: head + "Какое поле изменить?", buttons: [...chunk(fs.filter((f) => f.id !== "city").map((f) => ({ text: f.label, callback_data: `sg:e:${f.id}` })), 2), [BACK, CANCEL]] };
  }
  const f = fieldById(d.data, d.step);
  if (!f) return { text: head + "Что-то пошло не так, начните заново: /suggest", buttons: [[CANCEL]] };
  const ask = `${esc(f.ask)}`;
  switch (f.kind) {
    case "enum": return { text: head + ask, buttons: [...chunk(f.options!.map((o, i) => ({ text: o.l, callback_data: `sg:o:${i}` })), f.options!.length > 4 ? 2 : 3), nav(!f.required)] };
    case "bool": return { text: head + ask, buttons: [[{ text: "Да", callback_data: "sg:o:1" }, { text: "Нет", callback_data: "sg:o:0" }], nav(!f.required)] };
    case "multi": {
      const on = new Set((d.data[f.id] as string[] | undefined) ?? []);
      return { text: head + ask, buttons: [...chunk(f.options!.map((o, i) => ({ text: `${on.has(o.v) ? "✅ " : ""}${o.l}`, callback_data: `sg:m:${i}` })), 2), [{ text: "Готово", callback_data: "sg:md" }], nav(!f.required)] };
    }
    case "date": {
      const month = d.cal ?? today.slice(0, 7);
      return { text: head + ask, buttons: [...calendar(month, today), nav(!f.required)] };
    }
    default: return { text: head + ask, buttons: [nav(!f.required)] };
  }
}

// ---- transitions
export type StepResult = { done?: "cancel" | "submit"; notice?: string; error?: string };
const nextAfter = (d: Draft): string => {
  const missing = firstMissing(d.data);
  if (d.editing) { if (missing) return missing; d.editing = false; return "preview"; } // a changed answer can bring a new question in: ask it, then back to the preview
  const ids = stepIds(d.data);
  const i = ids.indexOf(d.step);
  return ids[i + 1] ?? "preview";
};
const goto = (d: Draft, step: string) => { d.trail.push(d.step); d.step = step; };

/** One answer to the current step (text, or the value a button stands for). */
export function answerStep(d: Draft, raw: unknown, now: Date): StepResult {
  const f = fieldById(d.data, d.step);
  if (!f) return { error: "Выберите вариант кнопкой" };
  const r = checkField(f, raw, now);
  if (!r.ok) return { error: r.error };
  d.data[f.id] = r.value;
  d.cal = null;
  // an answer that depended on this one and is no longer one of its options is asked again (the group changed, the kind did not fit)
  for (const g of fieldList(d.data)) if (g.optionsBy?.field === f.id && d.data[g.id] !== undefined && !g.options?.some((o) => o.v === d.data[g.id])) delete d.data[g.id];
  goto(d, nextAfter(d));
  return { notice: r.notice };
}

export function skipStep(d: Draft): StepResult {
  const f = fieldById(d.data, d.step);
  if (!f || f.required) return { error: "Это поле обязательное" };
  if (f.nudge && !d.nudged && !has(d.data[f.id])) { d.nudged = true; return { notice: "Ссылка очень помогает проверке. Добавьте её, или нажмите «Пропустить» ещё раз." }; }
  delete d.data[f.id];
  goto(d, nextAfter(d));
  return {};
}

export function back(d: Draft): StepResult {
  if (d.step === "city") return { done: "cancel" };
  const prev = d.trail.pop();
  d.editing = false;
  d.cal = null;
  d.step = prev ?? "city";
  return {};
}

/** A button press. `now` only matters for dates. */
export function press(d: Draft, data: string, now: Date, today: string): StepResult {
  const [, op, arg] = data.split(":");
  if (op === "x") return { done: "cancel" };
  if (op === "b") return back(d);
  if (op === "n") return {};
  if (op === "s") return skipStep(d);
  if (op === "go") return d.step === "preview" ? { done: "submit" } : {};
  if (op === "cc" && d.step === "type") { goto(d, "city"); return {}; }
  if (op === "c" && d.step === "city" && CITIES.includes(arg as City)) { d.data.city = arg; goto(d, "type"); return {}; }
  if (op === "t" && d.step === "type" && isSuggestType(arg)) {
    if (d.data.type !== arg) { for (const k of Object.keys(d.data)) if (k !== "city") delete d.data[k]; }
    d.data.type = arg as SuggestType;
    for (const [k, v] of Object.entries(SCHEMAS[arg as SuggestType].defaults ?? {})) d.data[k] = v;
    goto(d, nextAfter(d));
    return {};
  }
  if (op === "ed" && d.step === "preview") { goto(d, "edit"); return {}; }
  if (op === "e" && d.step === "edit" && fieldById(d.data, arg)) { d.editing = true; goto(d, arg); return {}; }
  const f = fieldById(d.data, d.step);
  if (!f) return {};
  if (op === "o" && (f.kind === "enum" || f.kind === "bool")) {
    const i = Number(arg);
    if (f.kind === "bool") return i === 1 || i === 0 ? answerStep(d, i === 1, now) : {};
    const opt = f.options?.[i];
    return opt ? answerStep(d, opt.v, now) : {};
  }
  if (op === "m" && f.kind === "multi") {
    const opt = f.options?.[Number(arg)];
    if (!opt) return {};
    const on = new Set((d.data[f.id] as string[] | undefined) ?? []);
    if (!on.delete(opt.v)) on.add(opt.v);
    d.data[f.id] = f.options!.map((o) => o.v).filter((v) => on.has(v));
    return {};
  }
  if (op === "md" && f.kind === "multi") return answerStep(d, d.data[f.id] ?? [], now);
  if (op === "cm" && f.kind === "date" && /^\d{4}-\d{2}$/.test(arg)) { d.cal = arg; return {}; }
  if (op === "cd" && f.kind === "date") return answerStep(d, arg, now);
  void today;
  return {};
}

/** Free text typed at the current step. Button-only steps refuse it. */
export function typed(d: Draft, text: string, now: Date): StepResult {
  const f = fieldById(d.data, d.step);
  if (!f || !["text", "price", "link"].includes(f.kind)) return { error: "Выберите вариант кнопкой" };
  return answerStep(d, text, now);
}
export const wantsText = (d: Draft) => { const f = fieldById(d.data, d.step); return !!f && ["text", "price", "link"].includes(f.kind); };
