// The card of a suggested place, built from the schema: the same lines for the preview, the admin and the "already exists" reply.
// Temporary and permanent exhibitions use the bot's exhibition card instead (placeSuggest.previewHtml).
import { esc } from "../events/format.ts";
import { activityLabelOf } from "../events/typeMap.ts";
import { COMMON_HEAD, COMMON_TAIL, SCHEMAS, isSuggestType, resolveField } from "./schemas.ts";
import { showValue } from "./engine.ts";

export const BY_USERS_MARK = "👥 от участников";
const EMOJI: Record<string, string> = { cafe: "☕", theater: "🎭", walk: "🚶", cinema: "🎬", board_games: "🎲", sport: "⚽" };
const safeHref = (u: string) => esc(u).replace(/"/g, "&quot;");

export function placeCard(data: Record<string, unknown>, o: { byUsers?: boolean } = {}): string {
  if (!isSuggestType(data.type)) return "";
  const schema = SCHEMAS[data.type];
  const fields = [...COMMON_HEAD, ...schema.fields, ...COMMON_TAIL].map((f) => resolveField(f, data));
  const by = (id: string) => fields.find((f) => f.id === id);
  const kind = schema.kindField ? by(schema.kindField) : null;
  const kindText = kind && data[kind.id] !== undefined ? showValue(kind, data[kind.id]) : null;
  const lines = [`${EMOJI[data.type] ?? "📍"} <b>${esc(String(data.name ?? ""))}</b>`, esc([activityLabelOf(data.type), kindText].filter(Boolean).join(" · "))];
  if (data.address) lines.push(`📍 ${esc(String(data.address))}`);
  for (const f of fields.filter((x) => schema.fields.some((s) => s.id === x.id))) {
    if (f.id === schema.kindField || f.kind === "link" || f.card === "hidden") continue;
    const v = data[f.id];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
    lines.push(`${esc(f.label)}: ${esc(showValue(f, v))}`);
  }
  if (!schema.fields.some((f) => f.id === "price") && schema.defaults?.price) lines.push(`Цена: ${esc(String(schema.defaults.price))}`);
  if (data.note) lines.push(esc(String(data.note)));
  if (typeof data.link === "string" && /^https:\/\//.test(data.link)) lines.push(`🔗 <a href="${safeHref(data.link)}">Подробнее</a>`);
  if (o.byUsers) lines.push(BY_USERS_MARK);
  return lines.join("\n");
}
