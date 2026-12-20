// Admin bot: /sources, /preview, /addevent (guided), and the Включить/Отклонить buttons. Only ADMIN_TELEGRAM_ID is served.
import { computeStats, computeTop, formatStats, formatTop, parsePeriod } from "../analytics/stats.ts";
import { gateConfig } from "../gate/gate.ts";
import { logUsage } from "../analytics/usage.ts";
import { gateBlocks } from "../gate/botGate.ts";
import type { Env } from "./types.ts";
import type { Db } from "./db.ts";
import { getState, inTx, setState } from "./db.ts";
import { approveSource, confirmTerms, rejectSource } from "./discovery.ts";
import { runDigest } from "./digest.ts";
import { clubCard, esc, splitLines } from "./format.ts";
import { OTHER_GROUP, countGroups, groupOf, groupsFor } from "../places/groups.ts";
import type { ActivityId } from "./typeMap.ts";
import { PLACE_TYPES, loadPlaces, placeCardHtml } from "../places/list.ts";
import { parseAddCinema, upsertCinema } from "./cinemas.ts";
import { parseAddWalk, upsertWalk } from "./walks.ts";
import { parseAddBg, upsertBg } from "./boardgames.ts";
import { parseAddSport, upsertSport } from "./sports.ts";
import { KIND_LABEL, parseAddVenue, upsertClub, type KindDetail } from "./clubs.ts";
import { upsertBatch } from "./ingest.ts";
import { normalizeItem } from "./normalize.ts";
import { MANUAL_SOURCE_NAME } from "./sources.ts";
import { handlePublic } from "./flow.ts";
import { DESCRIBE_COMMANDS, describeAdminReply } from "./describeAdmin.ts";
import { PRICE_COMMANDS, priceAdminReply } from "./priceAdmin.ts";
import { guardedCallback, guardedMessage } from "./guard.ts";
import { CURATE_COMMANDS, curateReplies } from "./curateAdmin.ts";
import { handleAdminText, handleModerationCallback, handleSuggestCallback, handleSuggestCommand, handleSuggestText, handleUserAdminCommand, USER_ADMIN_COMMANDS } from "./suggest.ts";
import type { ChatType } from "./query.ts";
import { parseCity } from "./query.ts";
import { answerCallback, editMessage, sendMessage } from "./tg.ts";
import { addDays, parseDay, romeDate, romeLocal } from "./time.ts";
import type { City, SourceRow } from "./types.ts";

type Update = {
  message?: { chat: { id: number; type?: ChatType }; from?: { id: number; is_bot?: boolean }; sender_chat?: unknown; text?: string; message_id?: number };
  callback_query?: { id: string; from: { id: number; is_bot?: boolean }; data?: string; message?: { chat: { id: number }; message_id: number } };
};
type Ctx = { db: Db; env: Env; f?: typeof fetch; now?: Date };

const isAdmin = (env: Env, id?: number) => !!id && !!env.ADMIN_TELEGRAM_ID && String(id) === String(env.ADMIN_TELEGRAM_ID).trim();

export async function sourcesText(db: Db): Promise<string> {
  const r = await db.query(
    `SELECT city, name, status, enabled, terms_checked_at, robots_ok, last_run_at, last_run_status, events_30d FROM event_sources WHERE kind <> 'manual' ORDER BY city, trust_rank, name`,
  );
  if (!r.rows.length) return "Источников нет. Запустите npm run events:seed.";
  return r.rows
    .map((s) => {
      const flags = [s.enabled ? "вкл" : "выкл", s.terms_checked_at ? "условия ✓" : "условия ✗", s.robots_ok === false ? "robots ✗" : ""].filter(Boolean).join(", ");
      const last = s.last_run_at ? `${romeDate(new Date(s.last_run_at))} ${s.last_run_status}` : "не запускался";
      return `<b>${esc(s.name)}</b> (${s.city}) — ${s.status}; ${flags}\n   последний: ${last}; событий за 30 дн: ${s.events_30d}`;
    })
    .join("\n");
}

// ---- /venues and /venue
const fmtD = (d: Date) => d.toISOString().slice(0, 10);
export async function venuesText(db: Db, city: City): Promise<string> {
  const r = await db.query(
    `SELECT v.id, v.name, v.parent_venue_id, v.website, v.outside_city, s.status, s.enabled, s.terms_checked_at, s.last_run_at, s.last_run_status,
            (SELECT count(*)::int FROM events e WHERE e.venue_id = v.id AND e.category = 'exhibition' AND e.status = 'ok' AND COALESCE(e.end_at, e.start_at) >= now() AND e.start_at <= now()) AS active_n
     FROM venues v LEFT JOIN event_sources s ON s.id = v.source_id WHERE v.city = $1 AND v.type NOT IN ('club', 'cafe', 'cinema', 'walk', 'boardgames', 'sport') ORDER BY (v.parent_venue_id IS NOT NULL), v.name`,
    [city],
  );
  if (!r.rows.length) return `Площадок (${city}) нет. Запустите npm run events:seed.`;
  const lines = r.rows.map((v) => {
    const state = !v.status ? "без страницы выставок" : `${v.status}${v.enabled ? "" : ", выкл"}${v.terms_checked_at ? "" : ", условия ✗"}`;
    const last = v.last_run_at ? `${fmtD(new Date(v.last_run_at))} ${v.last_run_status}` : "не проверялась";
    return `${v.parent_venue_id ? "   ↳ " : ""}<b>${esc(v.name)}</b>${v.outside_city ? " (за городом)" : ""} <code>${String(v.id).slice(0, 8)}</code>\n   ${esc(state)}; проверка: ${esc(last)}; выставок сейчас: ${v.active_n}`;
  });
  return lines.join("\n");
}
/** /venues clubs <city>: the night clubs of a city as cards. */
export async function clubsText(db: Db, city: City): Promise<string[]> {
  const r = await db.query("SELECT id, name, address, website, kind_detail, members_only, outside_city FROM venues WHERE city = $1 AND type = 'club' ORDER BY outside_city, name", [city]);
  if (!r.rows.length) return [`Клубов (${city}) нет. Запустите npm run events:seed или добавьте: /addvenue`];
  const cards = r.rows.map((v) => clubCard({ ...v, kind_label: v.kind_detail ? KIND_LABEL[v.kind_detail as KindDetail] ?? v.kind_detail : null }));
  return splitLines([`<b>Клубы · ${esc(city)}: ${r.rows.length}</b>`, ...cards.flatMap((c) => ["", c])]);
}
/** /venues cafes|cinemas <city>: the places of a type. With groups: counts per group, the places with no group, then every place under its group; without: counts per kind, then the cards. */
export async function placesText(db: Db, city: City, type: ActivityId, env: Env = {}): Promise<string[]> {
  const t = PLACE_TYPES[type]!;
  const places = await loadPlaces(db, city, type);
  if (!places.length) return [`${t.adminTitle ?? t.title} (${city}): нет. Запустите npm run events:seed${type === "cinema" ? " или добавьте: /addvenue Название | адрес | сайт | cinema:arthouse" : ""}.`];
  const head = [`<b>${esc(t.adminTitle ?? t.title)} · ${esc(city)}: ${places.length}</b>`];
  if (groupsFor(type, env).length) {
    const counts = countGroups(type, places.map((p) => p.kind_detail), env);
    head.push(...counts.map((c) => `${c.group.emoji} ${esc(c.group.label)}: ${c.count}`));
    const noGroup = places.filter((p) => groupOf(type, p.kind_detail, env).key === OTHER_GROUP.key);
    head.push(...(t.headNote?.(places) ?? []));
    head.push(noGroup.length ? `Без раздела (${noGroup.length}): ${noGroup.map((p) => esc(p.name)).join(", ")}` : "Без раздела: нет");
    const body = counts.flatMap((c) => ["", `<b>${c.group.emoji} ${esc(c.group.label)}</b>`, ...places.filter((p) => groupOf(type, p.kind_detail, env).key === c.group.key).map((p) => placeCardHtml(p, type, env, city)).flatMap((x) => [x, ""]).slice(0, -1)]);
    return splitLines([...head, ...body]);
  }
  const kinds = Object.entries(places.reduce<Record<string, number>>((m, c) => ((m[c.kind_detail ?? "—"] = (m[c.kind_detail ?? "—"] ?? 0) + 1), m), {})).map(([k, n]) => `${t.kinds[k] ?? "тип не указан"}: ${n}`);
  return splitLines([...head, esc(kinds.join(" · ")), ...places.flatMap((c) => ["", `${placeCardHtml(c, type, env, city)} <code>${c.id.slice(0, 8)}</code>`])]);
}
export async function addVenueReply(db: Db, text: string): Promise<string> {
  const sp = parseAddSport(text);
  if (sp) {
    if (!sp.ok) return esc(sp.error);
    const r = await upsertSport(db, sp.city, sp.place);
    if (r.action === "skipped") return `Не добавлено: «${esc(r.matched ?? "")}» уже есть (${esc(r.reason ?? "")}).`;
    return `${r.action === "created" ? "Добавлено" : r.action === "updated" ? "Обновлено" : "Уже есть, без изменений"}: ${esc(sp.place.name)} (${sp.city}, спорт)`;
  }
  const bg = parseAddBg(text);
  if (bg) {
    if (!bg.ok) return esc(bg.error);
    const r = await upsertBg(db, bg.city, bg.place);
    if (r.action === "skipped") return `Не добавлено: «${esc(r.matched ?? "")}» уже есть (${esc(r.reason ?? "")}).`;
    return `${r.action === "created" ? "Добавлено" : r.action === "updated" ? "Обновлено" : "Уже есть, без изменений"}: ${esc(bg.place.name)} (${bg.city}, настолки)`;
  }
  const wk = parseAddWalk(text);
  if (wk) {
    if (!wk.ok) return esc(wk.error);
    const r = await upsertWalk(db, wk.city, wk.walk);
    if (r.action === "skipped") return `Не добавлено: «${esc(r.matched ?? "")}» уже есть (${esc(r.reason ?? "")}).`;
    return `${r.action === "created" ? "Добавлено" : r.action === "updated" ? "Обновлено" : "Уже есть, без изменений"}: ${esc(wk.walk.name)} (${wk.city}, прогулка)`;
  }
  const cin = parseAddCinema(text);
  if (cin) {
    if (!cin.ok) return esc(cin.error);
    const r = await upsertCinema(db, cin.city, cin.cinema);
    if (r.action === "skipped") return `Не добавлено: «${esc(r.matched ?? "")}» уже есть (${esc(r.reason ?? "")}).`;
    return `${r.action === "created" ? "Добавлено" : r.action === "updated" ? "Обновлено" : "Уже есть, без изменений"}: ${esc(cin.cinema.name)} (${cin.city}, кинотеатр)`;
  }
  const p = parseAddVenue(text);
  if (!p.ok) return esc(p.error);
  const r = await upsertClub(db, p.city, p.club);
  if (r.action === "conflict") return `Не добавлено: площадка «${esc(r.matched ?? "")}» уже есть с другим адресом (названия площадок уникальны в городе). Измените название.`;
  const head = r.action === "created" ? "Добавлено" : r.action === "updated" ? `Обновлено (объединено с «${esc(r.matched ?? "")}»)` : "Уже есть, без изменений";
  return `${head}: ${esc(p.club.name)} (${p.city})`;
}
export async function venueText(db: Db, key: string): Promise<string> {
  const k = key.trim().toLowerCase();
  const r = await db.query("SELECT * FROM venues WHERE id::text LIKE $1 OR lower(name) LIKE $2 ORDER BY name LIMIT 1", [`${k}%`, `%${k}%`]);
  const v = r.rows[0];
  if (!v) return "Площадка не найдена. Список: /venues";
  const ex = await db.query(
    `SELECT title, start_at, end_at, status FROM events WHERE venue_id = $1 AND category = 'exhibition' AND COALESCE(end_at, start_at) >= now() ORDER BY start_at`,
    [v.id],
  );
  if (v.type === "club") return clubCard({ ...v, kind_label: v.kind_detail ? KIND_LABEL[v.kind_detail as KindDetail] ?? v.kind_detail : null });
  const head = `<b>${esc(v.name)}</b>${v.website ? `\n${esc(v.website)}` : ""}${v.notes ? `\n<i>${esc(v.notes)}</i>` : ""}`;
  const list = ex.rows.length ? ex.rows.map((e) => `• ${esc(e.title)} — ${fmtD(new Date(e.start_at))} … ${e.end_at ? fmtD(new Date(e.end_at)) : "?"} [${e.status}]`).join("\n") : "Выставок в базе нет.";
  return `${head}\n\n${list}`;
}

// ---- /addevent ---------------------------------------------------------------------------------------
const STEPS = ["title", "date", "time", "place", "price", "url"] as const;
type Step = (typeof STEPS)[number];
const PROMPTS: Record<Step, string> = {
  title: "Название события?",
  date: "Дата? (ГГГГ-ММ-ДД или ДД.ММ.ГГГГ)",
  time: "Время? (ЧЧ:ММ, или «-» если неизвестно)",
  place: "Место?",
  price: "Цена? (например «бесплатно», «€12», «-» если неизвестна)",
  url: "Ссылка? (или «-»)",
};
type Dialog = { step: Step; city: City; data: Partial<Record<Step, string>> };

export function parseDateInput(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    const d = t.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (d) m = [t, d[3], d[2].padStart(2, "0"), d[1].padStart(2, "0")] as unknown as RegExpMatchArray;
  }
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const p = parseDay(iso);
  return Number.isNaN(p.getTime()) || romeDate(p) !== iso ? null : iso;
}

export async function saveManualEvent(db: Db, city: City, d: Partial<Record<Step, string>>, now: Date): Promise<{ ok: true; id: string | null } | { ok: false; reason: string }> {
  const iso = parseDateInput(d.date ?? "");
  if (!iso) return { ok: false, reason: "неверная дата" };
  const time = d.time && /^\d{1,2}:\d{2}$/.test(d.time.trim()) ? d.time.trim().padStart(5, "0") : null;
  const srcRow = (await db.query("SELECT * FROM event_sources WHERE city = $1 AND name = $2", [city, MANUAL_SOURCE_NAME])).rows[0] as SourceRow | undefined;
  if (!srcRow) return { ok: false, reason: "нет источника Manual: запустите events:seed" };
  const dash = (v?: string) => (v && v.trim() !== "-" ? v.trim() : null);
  const verdict = normalizeItem(
    { title: d.title ?? "", start: time ? `${iso}T${time}` : iso, place: dash(d.place), priceText: dash(d.price), url: dash(d.url), sourceUrl: "manual", timeInText: time ? true : undefined },
    { city, domain: null, fetchMethod: "manual" },
    { from: addDays(now, -1), to: addDays(now, 3 * 365) },
    now,
  );
  if (!verdict.ok) return { ok: false, reason: verdict.reason };
  const res = await inTx(db, (q) => upsertBatch(q, srcRow, null, [{ ev: verdict.event, raw: { title: verdict.event.title, start: verdict.event.startAt.toISOString(), sourceUrl: "manual" } }]));
  void res;
  return { ok: true, id: null };
}

async function advance(c: Ctx, chat: number, text: string, dlg: Dialog) {
  dlg.data[dlg.step] = text.trim();
  const next = STEPS[STEPS.indexOf(dlg.step) + 1];
  if (next) {
    dlg.step = next;
    await setState(c.db, `dialog:${chat}`, dlg);
    return sendMessage(chat, PROMPTS[next], undefined, c.env, c.f);
  }
  await c.db.query("DELETE FROM app_state WHERE key = $1", [`dialog:${chat}`]);
  const r = await saveManualEvent(c.db, dlg.city, dlg.data, c.now ?? new Date());
  return sendMessage(chat, r.ok ? "Сохранено (источник manual, приоритет 0)." : `Не сохранено: ${esc(r.reason)}`, undefined, c.env, c.f);
}

// Admin-only commands handled below (private chat with ADMIN_TELEGRAM_ID). src/bot/commands.ts checks its admin list against this.
export const ADMIN_COMMANDS_HANDLED = ["/sources", "/venues", "/venue", "/addvenue", "/preview", "/addevent", "/cancel", ...DESCRIBE_COMMANDS, ...PRICE_COMMANDS, ...CURATE_COMMANDS, ...USER_ADMIN_COMMANDS, "/stats"] as const;

// Entry point of the webhook: every handler runs inside the guard (answer the callback, log, "Что-то пошло не так" + [Назад]).
export async function handleUpdate(u: Update, c: Ctx): Promise<void> {
  // the channel gate (off unless GATE_CHANNEL is set): a non-subscriber is answered there and goes no further
  if (await gateBlocks(u, c, (u2) => handleUpdate(u2 as Update, c))) return;
  await logBotTraffic(u, c);
  if (u.callback_query) return guardedCallback(u.callback_query, c, (c2) => dispatchUpdate(u, { ...c, f: c2.f }));
  if (u.message) return guardedMessage(u.message, c, () => dispatchUpdate(u, c));
}

// Counts only (docs/analytics.md): a private message (not an admin command), a button tap by its prefix ("f:g", never the full data).
const USER_BUTTONS = ["f", "q", "sg", "my"]; // /events, old /events, /suggest, /myevents; moderation and source buttons are the admin's tools
async function logBotTraffic(u: Update, c: Ctx): Promise<void> {
  const m = u.message;
  if (m?.from && !m.from.is_bot && (m.chat.type ?? "private") === "private") {
    const cmd = (m.text ?? "").trim().split(/[\s@]/)[0];
    if (isAdmin(c.env, m.from.id) && (ADMIN_COMMANDS_HANDLED as readonly string[]).includes(cmd)) return;
    await logUsage(c.db, m.from.id, "bot_message");
    return;
  }
  const cb = u.callback_query;
  if (cb && !cb.from.is_bot && cb.data) {
    const [ns, a] = cb.data.split(":");
    if (USER_BUTTONS.includes(ns)) await logUsage(c.db, cb.from.id, "bot_callback", { kind: a ? `${ns}:${a}` : ns });
  }
}

async function dispatchUpdate(u: Update, c: Ctx): Promise<void> {
  const cb = u.callback_query;
  if (cb) {
    if (cb.data?.startsWith("f:") || cb.data?.startsWith("q:")) return handlePublic(u as Parameters<typeof handlePublic>[0], c); // /events flow buttons (q: = old buttons: "menu is stale")
    if (cb.data?.startsWith("sg:") || cb.data?.startsWith("my:")) return handleSuggestCallback(cb, c); // /suggest form and /myevents (any user)
    if (cb.data?.startsWith("um:")) return handleModerationCallback(cb, c); // moderation of user events (checks the admin itself)
    if (!isAdmin(c.env, cb.from.id)) return void (await answerCallback(cb.id, "Нет доступа", c.env, c.f));
    const [ns, action, id] = (cb.data ?? "").split(":");
    if (ns === "ev" && id) {
      // new exhibition from a venue page: «Показать» publishes it, «Скрыть» hides it for good
      const r = await c.db.query("UPDATE events SET status = $2, updated_at = now() WHERE id = $1 AND category = 'exhibition' RETURNING title", [id, action === "show" ? "ok" : "rejected"]);
      await answerCallback(cb.id, r.rows[0] ? (action === "show" ? "Показываю" : "Скрыто") : "Не найдено", c.env, c.f);
      if (r.rows[0] && cb.message) await editMessage(cb.message.chat.id, cb.message.message_id, `${action === "show" ? "✅ Показывается" : "🚫 Скрыта"}: ${esc(r.rows[0].title)}`, c.env, c.f);
      return;
    }
    if (ns !== "src" || !id) return void (await answerCallback(cb.id, undefined, c.env, c.f));
    const chat = cb.message?.chat.id ?? Number(c.env.ADMIN_TELEGRAM_ID);
    const edit = (t: string) => (cb.message ? editMessage(chat, cb.message.message_id, t, c.env, c.f) : sendMessage(chat, t, undefined, c.env, c.f));
    if (action === "approve") {
      const s = await approveSource(c.db, id);
      await answerCallback(cb.id, s ? "Включено" : "Уже обработано", c.env, c.f);
      if (s) await sendMessage(chat, `«${esc(s.name)}» включён. Вы проверили robots.txt и условия использования сайта?`, [[{ text: "Да, проверила", callback_data: `src:terms:${id}` }, { text: "Нет, пока нет", callback_data: `src:termsno:${id}` }]], c.env, c.f);
    } else if (action === "terms") {
      const ok = await confirmTerms(c.db, id);
      await answerCallback(cb.id, ok ? "Записано" : "Не найдено", c.env, c.f);
      if (ok) await edit("Условия подтверждены: источник будет опрашиваться.");
    } else if (action === "termsno") {
      await answerCallback(cb.id, undefined, c.env, c.f);
      await edit("Ок. Источник включён, но не опрашивается, пока не подтверждены условия (кнопка в /sources появится позже).");
    } else if (action === "reject") {
      const ok = await rejectSource(c.db, id);
      await answerCallback(cb.id, ok ? "Отклонено" : "Уже обработано", c.env, c.f);
      if (ok) await edit("Источник отклонён и больше не опрашивается.");
    }
    return;
  }

  const m = u.message;
  if (!m?.text) return;
  const chat = m.chat.id;
  const text = m.text.trim();
  const cmd = text.split(/[\s@]/)[0];
  // Admin commands work for the admin in a private chat only (a group would show the answer to everybody).
  // Everything else is a public query: /events, /tomorrow, /weekend, free text, mentions.
  const adminHere = isAdmin(c.env, m.from?.id) && (m.chat.type ?? "private") === "private" && !m.from?.is_bot;
  // Guided flows for everybody (private chat): /suggest, /myevents, and the text steps of an open /suggest form.
  if (cmd === "/suggest" || cmd === "/myevents") return handleSuggestCommand(cmd.slice(1) as "suggest" | "myevents", m as Parameters<typeof handleSuggestCommand>[1], c);
  if (adminHere && (await handleAdminText(m as Parameters<typeof handleAdminText>[0], c))) return; // reject reason / edit of a user event
  if (!text.startsWith("/") && (await handleSuggestText(m as Parameters<typeof handleSuggestText>[0], c))) return;
  const dlg0 = adminHere && !text.startsWith("/") ? await getState<Dialog>(c.db, `dialog:${chat}`) : null;
  if (!adminHere || !((ADMIN_COMMANDS_HANDLED as readonly string[]).includes(cmd) || dlg0)) {
    return handlePublic(u as Parameters<typeof handlePublic>[0], c);
  }
  if (cmd === "/stats") {
    const args = text.split(/\s+/).slice(1).map((x) => x.toLowerCase());
    const top = args.includes("top");
    const period = parsePeriod(args.find((x) => x !== "top"));
    if (!period) return void (await sendMessage(chat, "Период / Period: today, 7d, 30d, all. /stats 30d · /stats top 7d", undefined, c.env, c.f));
    const now = c.now ?? new Date();
    const out = top ? formatTop(await computeTop(c.db, period, now)) : formatStats(await computeStats(c.db, period, now, { gate: gateConfig(c.env, now) !== null }));
    return void (await sendMessage(chat, out, undefined, c.env, c.f));
  }
  if ((USER_ADMIN_COMMANDS as readonly string[]).includes(cmd)) return handleUserAdminCommand(cmd, text, chat, c);
  if ((CURATE_COMMANDS as readonly string[]).includes(cmd)) {
    for (const part of await curateReplies(cmd, text, { db: c.db, now: c.now })) await sendMessage(chat, part, undefined, c.env, c.f);
    return;
  }
  if ((PRICE_COMMANDS as readonly string[]).includes(cmd)) return void (await sendMessage(chat, await priceAdminReply(cmd, text, { db: c.db, env: c.env, now: c.now, f: c.f }), undefined, c.env, c.f));
  if ((DESCRIBE_COMMANDS as readonly string[]).includes(cmd)) return void (await sendMessage(chat, await describeAdminReply(cmd, text, { db: c.db, env: c.env, now: c.now, f: c.f }), undefined, c.env, c.f));
  if (cmd === "/sources") return void (await sendMessage(chat, await sourcesText(c.db), undefined, c.env, c.f));
  if (cmd === "/addvenue") return void (await sendMessage(chat, await addVenueReply(c.db, text), undefined, c.env, c.f));
  if (cmd === "/venues" && /\bcinemas?\b|кинотеатр/i.test(text)) { for (const part of await placesText(c.db, parseCity(text) ?? "parma", "cinema", c.env)) await sendMessage(chat, part, undefined, c.env, c.f); return; }
  if (cmd === "/venues" && /\bwalks?\b|прогулк/i.test(text)) { for (const part of await placesText(c.db, parseCity(text) ?? "parma", "walk", c.env)) await sendMessage(chat, part, undefined, c.env, c.f); return; }
  if (cmd === "/venues" && /\bsports?\b|спорт/i.test(text)) { for (const part of await placesText(c.db, parseCity(text) ?? "parma", "sport", c.env)) await sendMessage(chat, part, undefined, c.env, c.f); return; }
  if (cmd === "/venues" && /\bboard-?games?\b|настол/i.test(text)) { for (const part of await placesText(c.db, parseCity(text) ?? "parma", "board_games", c.env)) await sendMessage(chat, part, undefined, c.env, c.f); return; }
  if (cmd === "/venues" && /\bclubs?\b|клуб/i.test(text)) { for (const part of await clubsText(c.db, parseCity(text) ?? "parma")) await sendMessage(chat, part, undefined, c.env, c.f); return; }
  if (cmd === "/venues" && /\b(cafes?|cafe|кафе|бары?)\b/i.test(text)) { for (const part of await placesText(c.db, parseCity(text) ?? "parma", "cafe", c.env)) await sendMessage(chat, part, undefined, c.env, c.f); return; }
  if (cmd === "/venues") return void (await sendMessage(chat, await venuesText(c.db, parseCity(text) ?? "parma"), undefined, c.env, c.f));
  if (cmd === "/venue") return void (await sendMessage(chat, await venueText(c.db, text.replace(/^\/venue(@\w+)?\s*/i, "")), undefined, c.env, c.f));
  if (cmd === "/preview") {
    const out = await runDigest(c.db, "parma", { mode: "preview", env: c.env, fetchImpl: c.f, now: c.now });
    if (out.status !== "preview") await sendMessage(chat, `Превью: ${esc(out.status)}${out.reason ? ` (${esc(out.reason)})` : ""}`, undefined, c.env, c.f);
    return;
  }
  if (cmd === "/cancel") {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [`dialog:${chat}`]);
    return void (await sendMessage(chat, "Отменено.", undefined, c.env, c.f));
  }
  if (cmd === "/addevent") {
    await setState(c.db, `dialog:${chat}`, { step: "title", city: "parma", data: {} } satisfies Dialog);
    return void (await sendMessage(chat, `Добавляем событие в Парму. /cancel — отмена.\n${PROMPTS.title}`, undefined, c.env, c.f));
  }
  if (dlg0) await advance(c, chat, text, dlg0);
}
// romeLocal re-exported for tests that build dates
export { romeLocal };
