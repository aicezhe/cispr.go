// Admin curation commands: /missing (what the cards lack), /setprice <id> <text>, /setvenue <id> <venue name>.
import type { Db } from "./db.ts";
import { findEventId } from "./describe.ts";
import { esc, priceLabel, splitLines } from "./format.ts";
import { parsePrice } from "./price.ts";
import { parseCity } from "./query.ts";
import type { City } from "./types.ts";

export const CURATE_COMMANDS = ["/missing", "/setprice", "/setvenue"] as const;
type Ctx = { db: Db; now?: Date };

const short = (id: string) => id.slice(0, 8);
const MAX_ITEMS = 40;

/** Upcoming exhibitions (all fields) and events (price, link) with something missing, each with the command that fixes it. Returns messages. */
export async function missingReport(db: Db, city: City, now: Date): Promise<string[]> {
  const r = await db.query(
    `SELECT e.id, e.title, e.category, e.price_type, e.price_by, e.price_source_kind, e.description_short, e.url, e.venue_id, e.place_name, v.name AS venue_name, COALESCE(NULLIF(e.address_override, ''), v.address) AS address
     FROM events e LEFT JOIN venues v ON v.id = e.venue_id
     WHERE e.city = $1 AND e.status IN ('ok', 'needs_review') AND (e.permanent OR v.type = 'permanent_place' OR COALESCE(e.end_at, e.start_at) >= $2)
     ORDER BY (e.category = 'exhibition') DESC, e.title`,
    [city, now],
  );
  type Item = { id: string; title: string; exhibition: boolean; lacks: string[]; fixes: string[] };
  const unconfirmed: string[] = [];
  const items: Item[] = [];
  for (const x of r.rows) {
    const ex = x.category === "exhibition";
    const lacks: string[] = [];
    const fixes: string[] = [];
    const id = short(x.id);
    if (x.price_by === "llm" && x.price_type !== "unknown" && (x.price_source_kind === "aggregator" || x.price_source_kind === "press")) unconfirmed.push(`• ${esc(x.title)} <code>${id}</code> (${x.price_source_kind === "press" ? "пресса" : "агрегатор"})`);
    if (x.price_type === "unknown") { lacks.push("цена"); fixes.push(`/setprice ${id} intero € 8; ridotto € 5`); }
    if (ex && !x.description_short?.trim()) { lacks.push("описание"); fixes.push(`/describe ${id} текст до 200 символов`); }
    if (ex && !x.venue_id) { lacks.push("площадка"); fixes.push(`/setvenue ${id} название площадки`); }
    if (ex && x.venue_id && !x.address?.trim()) { lacks.push("адрес"); fixes.push(`адрес: поле address у площадки в data/venues_parma.json или у выставки в data/exhibitions.json`); }
    if (!x.url?.trim()) { lacks.push("ссылка"); fixes.push(ex ? `ссылка: official_url в data/exhibitions.json` : `ссылка: отредактировать событие`); }
    if (lacks.length) items.push({ id, title: x.title, exhibition: ex, lacks, fixes });
  }
  if (!items.length && !unconfirmed.length) return ["Всё заполнено: у ближайших выставок и событий есть цена, описание, площадка, адрес и ссылка."];
  const lines = [`<b>Чего не хватает · ${esc(city)}</b>`, `Выставок: ${items.filter((i) => i.exhibition).length}, событий: ${items.filter((i) => !i.exhibition).length}`];
  for (const i of items.slice(0, MAX_ITEMS)) {
    lines.push("", `${i.exhibition ? "🎨" : "•"} <b>${esc(i.title)}</b> <code>${i.id}</code>`, `   нет: ${i.lacks.join(", ")}`, ...i.fixes.map((f) => `   ${esc(f)}`));
  }
  if (items.length > MAX_ITEMS) lines.push("", `… и ещё ${items.length - MAX_ITEMS}.`);
  if (unconfirmed.length) lines.push("", "<b>Цена не подтверждена официальным источником</b> (в карточке: «уточняется»; проверить: /priceinfo id, задать: /setprice id цена)", ...unconfirmed.slice(0, MAX_ITEMS));
  return splitLines(lines);
}

export async function setPrice(db: Db, ref: string, text: string): Promise<string> {
  const id = await findEventId(db, ref);
  if (!id) return "Событие не найдено (нужен полный id или уникальное начало из 8+ символов).";
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "Использование: /setprice &lt;id&gt; &lt;цена&gt;, например: /setprice 1a2b3c4d intero € 8; ridotto € 5";
  if (t.length > 120 || /[<>]/.test(t)) return "Цена: до 120 символов, без HTML.";
  if (t === "-") {
    await db.query("UPDATE events SET price_type = 'unknown', price_from = NULL, price_to = NULL, price_reduced = NULL, price_weekend = NULL, price_note = NULL, price_by = NULL, price_evidence = NULL, price_source_url = NULL, price_source_hash = NULL, price_source_kind = NULL, price_checked_at = NULL, price_prompt_version = NULL, updated_at = now() WHERE id = $1", [id]);
    return "Цена сброшена (неизвестна).";
  }
  const p = parsePrice(t);
  if (p.type === "unknown") return "Не понял цену. Примеры: «€12», «intero € 8; ridotto € 5», «feriale € 13; festivo € 15», «da € 10», «ingresso libero». Сбросить: «-».";
  await db.query("UPDATE events SET price_type = $2, price_from = $3, price_to = $4, price_reduced = $5, price_weekend = $6, price_by = 'manual', price_evidence = NULL, price_source_url = NULL, price_source_hash = NULL, price_source_kind = NULL, price_prompt_version = NULL, price_checked_at = now(), updated_at = now() WHERE id = $1", [id, p.type, p.from, p.to, p.reduced ?? null, p.weekend ?? null]);
  const label = p.type === "free" ? "бесплатно" : priceLabel({ priceType: p.type, priceFrom: p.from, priceTo: p.to, priceReduced: p.reduced, priceWeekend: p.weekend });
  return `Цена сохранена: ${esc(label)}`;
}

export async function setVenue(db: Db, ref: string, name: string): Promise<string> {
  const id = await findEventId(db, ref);
  if (!id) return "Событие не найдено (нужен полный id или уникальное начало из 8+ символов).";
  const n = name.replace(/\s+/g, " ").trim();
  if (!n) return "Использование: /setvenue &lt;id&gt; &lt;название площадки&gt;. Список: /venues";
  if (n.length > 120 || /[<>]/.test(n)) return "Название площадки: до 120 символов, без HTML.";
  const ev = (await db.query("SELECT city FROM events WHERE id = $1", [id])).rows[0];
  const exact = (await db.query("SELECT id, name FROM venues WHERE city = $1 AND lower(name) = lower($2)", [ev.city, n])).rows;
  const found = exact.length ? exact : (await db.query("SELECT id, name FROM venues WHERE city = $1 AND name ILIKE $2 ORDER BY name LIMIT 6", [ev.city, `%${n.replace(/[\\%_]/g, "\\$&")}%`])).rows;
  if (!found.length) return `Площадка «${esc(n)}» не найдена в ${esc(ev.city)}. Список: /venues`;
  if (found.length > 1) return `Подходит несколько площадок, уточните название:\n${found.map((v: { name: string }) => `• ${esc(v.name)}`).join("\n")}`;
  await db.query("UPDATE events SET venue_id = $2, updated_at = now() WHERE id = $1", [id, found[0].id]);
  return `Площадка сохранена: ${esc(found[0].name)}`;
}

/** The HTML replies for one admin command. */
export async function curateReplies(cmd: string, text: string, c: Ctx): Promise<string[]> {
  const rest = text.replace(/^\/\S+\s*/, "");
  const [ref, ...tail] = rest.split(/\s+/);
  if (cmd === "/missing") return missingReport(c.db, parseCity(rest) ?? "parma", c.now ?? new Date());
  if (!ref) return [cmd === "/setprice" ? "Использование: /setprice &lt;id&gt; &lt;цена&gt;" : "Использование: /setvenue &lt;id&gt; &lt;название площадки&gt;"];
  return [cmd === "/setprice" ? await setPrice(c.db, ref, tail.join(" ")) : await setVenue(c.db, ref, tail.join(" "))];
}
