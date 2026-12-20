// Telegram side of user-submitted events: /suggest (guided, one edited message), /myevents, admin moderation callbacks and commands.
// Everything the user types goes through the same validators as the Mini App (submitValidate.ts) and submitEvent().
import { getState, setState, type Db } from "./db.ts";
import { allowQuery } from "./answer.ts";
import { esc } from "./format.ts";
import { parseDay } from "./query.ts";
import { answerCallback, editMessage, sendMessage, tg, type Button } from "./tg.ts";
import { dayMonth, romeDate, romeTime } from "./time.ts";
import { MENTION_NOTICE, stripMentions } from "../suggest/validate.ts";
import { CITY_RU, press, screen, typed, wantsText, type StepResult } from "../suggest/engine.ts";
import { deleteDraft, loadDraft, saveDraft, startDraft, submitPlace, validateDraft, adminEditPlace, type PlaceResult, type StoredDraft } from "./placeSuggest.ts";
import { previewHtml } from "./placePreview.ts";
import { validateSubmission } from "./submitValidate.ts";
import { CITIES, type City, type Env } from "./types.ts";
import {
  approveEvent, approvedSuggestions, cancelOwn, dm, getAuthor, hideButtons, loadCard, myEvents, pendingEvents, priceText, rejectEvent, reviewButtons, setAuthorFlag, cardText,
  type Ctx as UCtx,
} from "./userEvents.ts";

export type Ctx = { db: Db; env: Env; f?: typeof fetch; now?: Date };
type Msg = { chat: { id: number; type?: string }; from?: { id: number; is_bot?: boolean }; text?: string; message_id?: number };
type Cb = { id: string; from: { id: number; is_bot?: boolean }; data?: string; message?: { chat: { id: number }; message_id: number } };

export const isAdminId = (env: Env, id?: number) => !!id && !!env.ADMIN_TELEGRAM_ID && String(id) === String(env.ADMIN_TELEGRAM_ID).trim();
const uctx = (c: Ctx): UCtx => ({ env: c.env, f: c.f, now: c.now });
const nowOf = (c: Ctx) => c.now ?? new Date();

// ---------------------------------------------------------------- /suggest (a place, by type)
// One message edited through inline buttons. The steps and fields come from src/suggest/schemas.ts, the state machine is src/suggest/engine.ts,
// drafts live 24 h in suggest_drafts. Typed answers are deleted from the chat; links are never fetched here.
const closeText = (r: PlaceResult) =>
  r.ok ? (r.status === "ok" ? "Опубликовано! Спасибо 🙌" : "Отправлено на модерацию. Напишу, когда модератор решит. Статус: /myevents")
    : r.code === "duplicate" ? `Такое место уже есть. Спасибо!${r.existingHtml ? "\n\n" + r.existingHtml : ""}`
    : `Не отправлено: ${esc(r.error)}`;

async function render(c: Ctx, userId: number, d: StoredDraft, notice?: string) {
  const now = nowOf(c);
  const today = romeDate(now);
  const v = d.step === "preview" ? validateDraft(d.data, now) : null;
  const sc = screen(d, today, notice, v ? (v.ok ? previewHtml(v.value, now) : "Что-то не так с данными: " + esc(v.error)) : undefined);
  if (d.mid) {
    const r = await editMessage(d.chat, d.mid, sc.text, c.env, c.f, sc.buttons);
    if (r.ok || /not modified/i.test(r.description)) return void (await saveDraft(c.db, userId, d, now));
  }
  const r = await sendMessage(d.chat, sc.text, sc.buttons, c.env, c.f);
  if (r.ok) d.mid = r.result.message_id;
  await saveDraft(c.db, userId, d, now);
}

async function startSuggest(c: Ctx, userId: number, chat: number) {
  if ((await getAuthor(c.db, userId)).banned) return void (await sendMessage(chat, "Вы не можете предлагать места.", undefined, c.env, c.f));
  const pref = (await c.db.query("SELECT city FROM bot_user_prefs WHERE telegram_id = $1", [userId]).catch(() => ({ rows: [] as { city: string | null }[] }))).rows[0]?.city;
  const d = startDraft(CITIES.includes(pref as City) ? (pref as City) : null, chat);
  await deleteOldForm(c, userId, chat);
  await render(c, userId, d);
}
async function deleteOldForm(c: Ctx, userId: number, chat: number) {
  const old = await loadDraft(c.db, userId, nowOf(c));
  if (old?.mid) await editMessage(old.chat, old.mid, "Эта форма заменена новой.", c.env, c.f).catch(() => {});
  void chat;
}

export async function handleSuggestText(m: Msg, c: Ctx): Promise<boolean> {
  const userId = m.from?.id;
  if (!userId || m.chat.type !== "private" || !m.text) return false;
  const d = await loadDraft(c.db, userId, nowOf(c));
  if (!d || d.chat !== m.chat.id) return false;
  if (!wantsText(d)) return false; // button steps: free text goes to the public handler
  if (m.message_id) tg("deleteMessage", { chat_id: m.chat.id, message_id: m.message_id }, c.env, c.f).catch(() => {}); // keep the chat to one message
  const clean = stripMentions(m.text.trim());
  const r = typed(d, clean.text, nowOf(c));
  return void (await afterStep(c, userId, d, r, clean.stripped ? MENTION_NOTICE : undefined)), true;
}

async function afterStep(c: Ctx, userId: number, d: StoredDraft, r: StepResult, extraNotice?: string) {
  if (r.done === "cancel") return finishCancel(c, userId, d);
  if (r.done === "submit") return finishSubmit(c, userId, d);
  const notice = [r.error, r.notice, extraNotice].filter(Boolean).join(" ");
  return render(c, userId, d, notice || undefined);
}
async function finishCancel(c: Ctx, userId: number, d: StoredDraft) {
  await deleteDraft(c.db, userId);
  if (d.mid) await editMessage(d.chat, d.mid, "Отменено.", c.env, c.f);
}
async function finishSubmit(c: Ctx, userId: number, d: StoredDraft) {
  await deleteDraft(c.db, userId); // a second click finds no form: no double submit
  const r = await submitPlace(c.db, userId, d.data, uctx(c));
  if (!r.ok && r.code === "invalid") {
    // back to the field that was refused (its answer is dropped); after the new answer the flow returns to the preview
    if (r.field) { delete d.data[r.field]; d.trail.push(d.step); d.step = r.field; d.editing = true; }
    await saveDraft(c.db, userId, d, nowOf(c));
    return render(c, userId, d, r.error);
  }
  const text = closeText(r);
  if (d.mid) await editMessage(d.chat, d.mid, text, c.env, c.f);
  else await sendMessage(d.chat, text, undefined, c.env, c.f);
}

export async function handleSuggestCommand(name: "suggest" | "myevents", m: Msg, c: Ctx): Promise<void> {
  const userId = m.from?.id;
  if (!userId || m.from?.is_bot || m.chat.type !== "private") return;
  if (!(await allowQuery(c.db, userId, nowOf(c)))) return;
  if (name === "suggest") return startSuggest(c, userId, m.chat.id);
  return showMyEvents(c, userId, m.chat.id);
}

async function showMyEvents(c: Ctx, userId: number, chat: number) {
  const list = await myEvents(c.db, userId, nowOf(c));
  if (!list.length) return void (await sendMessage(chat, "Вы пока ничего не предлагали. Попробуйте /suggest", undefined, c.env, c.f));
  const lines = list.map((e) => {
    const where = e.suggestKind
      ? `${CITY_RU[e.city]} · ${esc(e.address ?? e.place)}`
      : `${dayMonth(new Date(e.startAt))}${e.allDay ? "" : " " + romeTime(new Date(e.startAt))} · ${esc(e.place)}`;
    return `${e.statusLabel} · <b>${esc(e.title)}</b>\n   ${where}${e.status === "rejected" && e.note ? `\n   Причина: ${esc(e.note)}` : ""}`;
  });
  const buttons: Button[][] = list.filter((e) => (e.suggestKind ? ["needs_review"] : ["needs_review", "ok"]).includes(e.status) && e.upcoming).slice(0, 8).map((e) => [{ text: `Отменить: ${e.title.slice(0, 30)}`, callback_data: `my:c:${e.id}` }]);
  await sendMessage(chat, `<b>Мои предложения</b>\n\n${lines.join("\n")}`, buttons.length ? buttons : undefined, c.env, c.f);
}

export async function handleSuggestCallback(cb: Cb, c: Ctx): Promise<void> {
  const ack = (t?: string) => answerCallback(cb.id, t, c.env, c.f);
  const data = cb.data ?? "";
  const userId = cb.from.id;
  if (cb.from.is_bot) return void (await ack());

  if (data.startsWith("my:c:")) {
    const r = await cancelOwn(c.db, data.slice(5), userId, nowOf(c)); // only the author's own event matches
    await ack(r.ok ? (r.changed ? "Отменено" : "Уже отменено") : r.error);
    if (r.ok && cb.message) await editMessage(cb.message.chat.id, cb.message.message_id, "Отменено. Список: /myevents", c.env, c.f);
    return;
  }

  const d = await loadDraft(c.db, userId, nowOf(c));
  if (!d || !cb.message || cb.message.chat.id !== d.chat || (d.mid && cb.message.message_id !== d.mid)) {
    return void (await ack("Эта форма устарела. Начните заново: /suggest"));
  }
  await ack();
  const r = press(d, data, nowOf(c), romeDate(nowOf(c)));
  return afterStep(c, userId, d, r);
}

// ---------------------------------------------------------------- moderation (admin only)
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const REASON_KEY = (chat: number) => `ureason:${chat}`;
const EDIT_KEY = (chat: number) => `uedit:${chat}`;

export async function handleModerationCallback(cb: Cb, c: Ctx): Promise<void> {
  const ack = (t?: string) => answerCallback(cb.id, t, c.env, c.f);
  if (!isAdminId(c.env, cb.from.id) || cb.from.is_bot) return void (await ack("Нет доступа"));
  const [, action, id] = (cb.data ?? "").split(":");
  if (!id || !isUuid(id)) return void (await ack());
  const chat = cb.message?.chat.id ?? Number(c.env.ADMIN_TELEGRAM_ID);
  const edit = (t: string, b?: Button[][]) => (cb.message ? editMessage(chat, cb.message.message_id, t, c.env, c.f, b) : sendMessage(chat, t, b, c.env, c.f));
  const card = await loadCard(c.db, id);
  const place = !!card?.suggest_kind;
  const title = card ? `<b>${esc(card.title)}</b>` : place ? "место" : "событие";

  if (action === "ok") {
    const r = await approveEvent(c.db, id);
    await ack(r.changed ? "Одобрено" : "Уже обработано");
    if (!r.changed) return;
    await edit(`✅ Одобрено: ${title}`, hideButtons(id)); // «Скрыть» stays: an approved item can be taken back later
    await dm(r.authorId, `✅ Ваш${place ? "е место" : "е событие"} «${esc(r.title)}» ${place ? "принято" : "одобрено и опубликовано"}. Спасибо!`, uctx(c));
    if (r.trustedNow) await sendMessage(chat, `⭐ Автор ${r.authorId} одобрен ${3}-й раз и теперь доверенный: его события публикуются сразу. Отменить: /untrust ${r.authorId}`, undefined, c.env, c.f);
  } else if (action === "no") {
    if (!card || card.status === "rejected" || card.status === "cancelled") return void (await ack("Уже обработано"));
    await ack();
    await setState(c.db, REASON_KEY(chat), { id });
    await edit(`Причина отклонения для ${title}? Напишите одной строкой или нажмите «Без причины».`, [[{ text: "Без причины", callback_data: `um:sk:${id}` }]]);
  } else if (action === "sk") {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [REASON_KEY(chat)]);
    await finishReject(c, id, null, chat, cb.message?.message_id);
    await ack();
  } else if (action === "hide") {
    await ack();
    await finishReject(c, id, null, chat, cb.message?.message_id);
  } else if (action === "ed") {
    await ack();
    if (!card) return;
    await setState(c.db, EDIT_KEY(chat), { id });
    await sendMessage(chat, place ? `Правка: ${title}\nПришлите «поле: значение», где поле — название, адрес, ссылка, заметка. «-» вместо значения очищает необязательное поле. «готово» — закончить.` : `Правка: ${title}\nПришлите «поле: значение», где поле — название, дата, время, место, цена, ссылка, описание. «готово» — закончить.`, undefined, c.env, c.f);
  } else if (action === "ban") {
    if (!card) return void (await ack());
    const authorId = Number(card.submitted_by_telegram_id);
    const r = await setAuthorFlag(c.db, authorId, "banned", true);
    await ack(r.changed ? "Забанен" : "Уже забанен");
    await edit(`🚫 Автор ${authorId} забанен, отклонено ожидающих событий: ${r.rejectedPending}.`);
  } else await ack();
}

async function finishReject(c: Ctx, id: string, reason: string | null, chat: number, mid?: number) {
  const card = await loadCard(c.db, id);
  const r = await rejectEvent(c.db, id, reason);
  const text = r.changed ? `❌ Отклонено: <b>${esc(card?.title ?? "")}</b>${reason ? `\nПричина: ${esc(reason)}` : ""}` : "Уже обработано.";
  if (mid) await editMessage(chat, mid, text, c.env, c.f);
  else await sendMessage(chat, text, undefined, c.env, c.f);
  if (r.changed) await dm(r.authorId, `❌ ${card?.suggest_kind ? "Место" : "Событие"} «${esc(r.title)}» не прошло проверку.${reason ? `\nПричина: ${esc(reason)}` : ""}`, uctx(c));
}

const FIELD_ALIASES: Record<string, string> = { название: "title", дата: "date", время: "time", место: "place", цена: "price", ссылка: "link", описание: "description" };

// Admin free text while a reject reason or an edit is pending. Returns true when the message was consumed.
export async function handleAdminText(m: Msg, c: Ctx): Promise<boolean> {
  const text = m.text?.trim() ?? "";
  if (!text || text.startsWith("/")) return false;
  const chat = m.chat.id;
  const rej = await getState<{ id: string }>(c.db, REASON_KEY(chat));
  if (rej) {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [REASON_KEY(chat)]);
    await finishReject(c, rej.id, text.replace(/\s+/g, " ").slice(0, 200), chat);
    return true;
  }
  const ed = await getState<{ id: string }>(c.db, EDIT_KEY(chat));
  if (!ed) return false;
  if (/^готово$/i.test(text)) {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [EDIT_KEY(chat)]);
    const card = await loadCard(c.db, ed.id);
    await sendMessage(chat, card ? cardText(card, "✏️ Правка сохранена") : "Готово.", card?.status === "needs_review" ? reviewButtons(ed.id) : undefined, c.env, c.f);
    return true;
  }
  const mm = text.match(/^([^:]{3,12}):\s*([\s\S]+)$/);
  const isPlace = !!(await loadCard(c.db, ed.id))?.suggest_kind;
  if (isPlace && mm) {
    const r = await adminEditPlace(c.db, ed.id, mm[1].trim(), stripMentions(mm[2]).text, nowOf(c));
    await sendMessage(chat, r.ok ? "Сохранено. Ещё поле или «готово»." : `Не сохранено: ${esc(r.error)}`, undefined, c.env, c.f);
    return true;
  }
  const field = mm ? FIELD_ALIASES[mm[1].trim().toLowerCase()] : null;
  if (!mm || !field) {
    await sendMessage(chat, "Формат: «поле: значение». Поля: название, дата, время, место, цена, ссылка, описание. «готово» — закончить.", undefined, c.env, c.f);
    return true;
  }
  const r = await adminEditField(c.db, ed.id, field, mm[2], uctx(c));
  await sendMessage(chat, r.ok ? "Сохранено. Ещё поле или «готово»." : `Не сохранено: ${esc(r.error)}`, undefined, c.env, c.f);
  return true;
}

export async function adminEditField(db: Db, id: string, field: string, value: string, ctx: UCtx): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = (await db.query("SELECT * FROM events WHERE id = $1 AND submitted_by_telegram_id IS NOT NULL", [id])).rows[0];
  if (!row) return { ok: false, error: "событие не найдено" };
  const now = ctx.now ?? new Date();
  const start = new Date(row.start_at);
  const raw: Record<string, unknown> = {
    city: row.city, type: "walk", title: row.title, date: romeDate(start), time: row.all_day ? null : romeTime(start), place: row.place_name,
    price: row.price_type === "free" ? "free" : row.price_type === "paid" && row.price_from !== null ? Number(row.price_from) : null, link: row.url, description: row.description_short,
  };
  raw[field] = field === "date" ? (parseDay(value, romeDate(now)) as { date?: string } | null)?.date ?? value : value;
  const v = validateSubmission(raw, now);
  if (!v.ok) return { ok: false, error: v.error };
  const { normalizeItem } = await import("./normalize.ts");
  const { fingerprint } = await import("./text.ts");
  const s = v.value;
  const n = normalizeItem(
    { title: s.title, start: s.time ? `${s.date}T${s.time}` : s.date, place: s.place, priceText: s.price === null ? null : s.price.kind === "free" ? "бесплатно" : `€${s.price.amount}`, url: s.link, sourceUrl: "user", timeInText: s.time ? true : undefined },
    { city: s.city, domain: null, fetchMethod: "manual" }, { from: new Date(now.getTime() - 86_400_000), to: new Date(now.getTime() + 400 * 86_400_000) }, now,
  );
  if (!n.ok) return { ok: false, error: n.reason };
  const e = n.event;
  const fp = fingerprint(e.title, e.placeName, e.startAt);
  if ((await db.query("SELECT 1 FROM events WHERE fingerprint = $1 AND id <> $2", [fp, id])).rows[0]) return { ok: false, error: "такое событие уже есть" };
  await db.query(
    `UPDATE events SET title=$2, start_at=$3, end_at=$4, all_day=$5, place_name=$6, price_type=$7, price_from=$8, price_to=$9, url=$10, description_short=$11, fingerprint=$12, updated_at=now() WHERE id=$1`,
    [id, e.title, e.startAt, e.endAt, e.allDay, e.placeName, e.priceType, e.priceFrom, e.priceTo, e.url, s.description, fp],
  );
  return { ok: true };
}

// ---------------------------------------------------------------- admin commands: /pending /trust /untrust /ban /unban
export const USER_ADMIN_COMMANDS = ["/pending", "/suggested", "/trust", "/untrust", "/ban", "/unban"] as const;

export async function handleUserAdminCommand(cmd: string, text: string, chat: number, c: Ctx): Promise<void> {
  const say = (t: string, b?: Button[][]) => sendMessage(chat, t, b, c.env, c.f);
  if (cmd === "/pending") {
    const { rows, total } = await pendingEvents(c.db);
    if (!rows.length) return void (await say("Нет событий на проверке."));
    await say(`На проверке: ${total}${total > rows.length ? ` (показаны ${rows.length})` : ""}`);
    for (const r of rows) await say(cardText(r), reviewButtons(r.id));
    return;
  }
  if (cmd === "/suggested") {
    // everything members suggested: first what waits for a decision, then what is already published (each with its own button)
    const wait = await pendingEvents(c.db);
    const done = await approvedSuggestions(c.db);
    if (!wait.rows.length && !done.rows.length) return void (await say("Предложений от участников пока нет."));
    await say(`📋 Предложенное участниками\nНа проверке: ${wait.total}${wait.total > wait.rows.length ? ` (показаны ${wait.rows.length})` : ""}\nПринято: ${done.total}${done.total > done.rows.length ? ` (показаны последние ${done.rows.length})` : ""}`);
    if (wait.rows.length) await say("🕓 На проверке: «Одобрить» или «Отклонить»");
    for (const r of wait.rows) await say(cardText(r), reviewButtons(r.id));
    if (done.rows.length) await say("✅ Принято: «Скрыть» убирает из афиши или списка мест");
    for (const r of done.rows) await say(cardText(r), hideButtons(r.id));
    return;
  }
  const arg = text.split(/\s+/)[1] ?? "";
  if (!/^\d{1,15}$/.test(arg)) return void (await say(`Использование: ${cmd} &lt;telegram id автора&gt;`));
  const id = Number(arg);
  if (cmd === "/trust" || cmd === "/untrust") {
    const r = await setAuthorFlag(c.db, id, "trusted", cmd === "/trust");
    return void (await say(r.changed ? `Автор ${id}: ${cmd === "/trust" ? "теперь доверенный" : "больше не доверенный"}.` : "Без изменений."));
  }
  const r = await setAuthorFlag(c.db, id, "banned", cmd === "/ban");
  await say(r.changed ? (cmd === "/ban" ? `Автор ${id} забанен, отклонено ожидающих: ${r.rejectedPending}.` : `Автор ${id} разбанен.`) : "Без изменений.");
}

export { priceText };
