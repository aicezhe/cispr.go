// Admin commands for prices: /priceinfo <id>, /reprice <id>. (/setprice <id> <text> lives in curateAdmin.ts and sets price_by = 'manual'.)
import type { Db } from "./db.ts";
import type { Env } from "./types.ts";
import { esc } from "./format.ts";
import { findEventId } from "./describe.ts";
import { createFetcher, type Fetcher } from "./fetcher.ts";
import { priceInfo, priceNowLabel, reprice } from "./prices.ts";

export const PRICE_COMMANDS = ["/priceinfo", "/reprice"] as const;
type Ctx = { db: Db; env: Env; now?: Date; fetcher?: Fetcher; f?: typeof fetch };

const BY: Record<string, string> = { llm: "модель по странице", manual: "вручную", source: "парсер источника" };

export async function priceAdminReply(cmd: string, text: string, c: Ctx): Promise<string> {
  const ref = text.replace(/^\/\S+\s*/, "").split(/\s+/)[0];
  if (!ref) return `Использование: ${cmd} &lt;id события&gt;`;
  const id = await findEventId(c.db, ref);
  if (!id) return "Событие не найдено (нужен полный id или уникальное начало из 8+ символов).";
  if (cmd === "/reprice") {
    const r = await reprice(c.db, id, { env: c.env, fetcher: c.fetcher ?? createFetcher(), f: c.f, now: c.now });
    if (r.status === "written" && r.price) return `Цена обновлена: ${esc(priceNowLabel({ type: r.price.type, from: r.price.from, to: r.price.to, reduced: r.price.reduced, weekend: r.price.weekend }))}\nИсточник: ${esc(r.url ?? "")} (${esc(r.kind ?? "")})`;
    return `Цена не обновлена (${esc(r.status)})${r.reason ? `: ${esc(r.reason)}` : ""}`;
  }
  const i = await priceInfo(c.db, id);
  if (!i) return "Событие не найдено.";
  const now = { type: i.price_type, from: i.price_from === null ? null : Number(i.price_from), to: i.price_to === null ? null : Number(i.price_to), reduced: i.price_reduced === null ? null : Number(i.price_reduced), weekend: i.price_weekend === null ? null : Number(i.price_weekend) };
  const ev: string[] = Array.isArray(i.price_evidence) ? i.price_evidence : [];
  return [
    `<b>${esc(i.title)}</b>`,
    `Цена: ${esc(priceNowLabel(now))}${i.price_note ? ` (${esc(i.price_note)})` : ""}`,
    `Кем задана: ${esc(i.price_by ? (BY[i.price_by] ?? i.price_by) : now.type === "unknown" ? "—" : "не определено")}`,
    ev.length ? `Цитаты из источника:\n${ev.map((q) => `• «${esc(q)}»`).join("\n")}` : "Цитаты: —",
    `Страница-источник: ${i.price_source_url ? esc(i.price_source_url) : "—"}; тип: ${esc(i.price_source_kind ?? "—")}`,
    `Проверено: ${i.price_checked_at ? esc(new Date(i.price_checked_at).toISOString()) : "—"}; хэш: ${i.price_source_hash ? esc(String(i.price_source_hash).slice(0, 12)) : "—"}; промпт: ${esc(i.price_prompt_version ?? "—")}`,
  ].join("\n");
}
