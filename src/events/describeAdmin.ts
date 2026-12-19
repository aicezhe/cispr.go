// Admin commands for event descriptions: /describe <id> <text>, /redescribe <id>, /describe_info <id>.
import type { Db } from "./db.ts";
import type { Env } from "./types.ts";
import { esc } from "./format.ts";
import { describeInfo, findEventId, MAX_SUMMARY, redescribe, setManualDescription } from "./describe.ts";
import { createFetcher, type Fetcher } from "./fetcher.ts";

export const DESCRIBE_COMMANDS = ["/describe", "/redescribe", "/describe_info"] as const;

type Ctx = { db: Db; env: Env; now?: Date; fetcher?: Fetcher; f?: typeof fetch };

const USAGE: Record<string, string> = {
  "/describe": `Использование: /describe &lt;id события&gt; &lt;текст, до ${MAX_SUMMARY} символов&gt;`,
  "/redescribe": "Использование: /redescribe &lt;id события&gt;",
  "/describe_info": "Использование: /describe_info &lt;id события&gt;",
};

/** Returns the HTML reply for the admin. `text` is the full message text. */
export async function describeAdminReply(cmd: string, text: string, c: Ctx): Promise<string> {
  const rest = text.replace(/^\/\S+\s*/, "");
  const [ref, ...tail] = rest.split(/\s+/);
  if (!ref) return USAGE[cmd] ?? "";
  const id = await findEventId(c.db, ref);
  if (!id) return "Событие не найдено (нужен полный id или уникальное начало из 8+ символов).";
  if (cmd === "/describe") {
    const body = rest.slice(rest.indexOf(ref) + ref.length).trim();
    if (!body) return USAGE[cmd];
    const r = await setManualDescription(c.db, id, body, c.now);
    return r.ok ? "Описание сохранено (manual). Модель его больше не перезапишет." : `Не сохранено: ${esc(r.reason)}`;
  }
  if (cmd === "/redescribe") {
    void tail;
    const r = await redescribe(c.db, id, { env: c.env, fetcher: c.fetcher ?? createFetcher(), f: c.f, now: c.now ?? new Date() });
    if (r.status === "written") return `Готово: ${esc(r.summary ?? "")}`;
    return `Не обновлено (${esc(r.status)})${r.reason ? `: ${esc(r.reason)}` : ""}`;
  }
  const i = await describeInfo(c.db, id);
  if (!i) return "Событие не найдено.";
  const ev: string[] = Array.isArray(i.description_evidence) ? i.description_evidence : [];
  return [
    `<b>${esc(i.title)}</b>`,
    `Описание: ${i.description_short ? esc(i.description_short) : "—"}`,
    `Кем задано: ${esc(i.description_by ?? (i.description_short ? "источник" : "—"))}`,
    ev.length ? `Цитаты из источника:\n${ev.map((q) => `• «${esc(q)}»`).join("\n")}` : "Цитаты: —",
    `Страница-источник: ${i.description_source_url ? esc(i.description_source_url) : "—"}`,
    `Хэш текста: ${i.description_source_hash ? esc(String(i.description_source_hash).slice(0, 12)) : "—"}; промпт: ${esc(i.description_prompt_version ?? "—")}; создано: ${i.description_generated_at ? esc(new Date(i.description_generated_at).toISOString()) : "—"}`,
  ].join("\n");
}
