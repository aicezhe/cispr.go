// Telegram side of user-submitted events: /suggest (guided, one edited message), /myevents, admin moderation callbacks and commands.
// Everything the user types goes through the same validators as the Mini App (submitValidate.ts) and submitEvent().
import { getState, setState, type Db } from "./db.ts";
import { allowQuery } from "./answer.ts";
import { esc } from "./format.ts";
import { addDays, parseDay } from "./query.ts";
import { answerCallback, editMessage, sendMessage, tg, type Button } from "./tg.ts";
import { dayMonth, parseDay as parseRomeDay, romeDate, romeTime, weekdayShort } from "./time.ts";
import { SUBMIT_TYPES, activityLabelOf, isActivityId, type ActivityId } from "./typeMap.ts";
import { checkDate, checkDescription, checkLink, checkPlace, checkPrice, checkTime, checkTitle, validateSubmission, type Submission } from "./submitValidate.ts";
import { CITIES, type City, type Env } from "./types.ts";
import {
  approveEvent, cancelOwn, dm, getAuthor, loadCard, myEvents, pendingEvents, priceText, rejectEvent, reviewButtons, setAuthorFlag, submitEvent, cardText,
  type Ctx as UCtx,
} from "./userEvents.ts";

export type Ctx = { db: Db; env: Env; f?: typeof fetch; now?: Date };
type Msg = { chat: { id: number; type?: string }; from?: { id: number; is_bot?: boolean }; text?: string; message_id?: number };
type Cb = { id: string; from: { id: number; is_bot?: boolean }; data?: string; message?: { chat: { id: number }; message_id: number } };

export const isAdminId = (env: Env, id?: number) => !!id && !!env.ADMIN_TELEGRAM_ID && String(id) === String(env.ADMIN_TELEGRAM_ID).trim();
const uctx = (c: Ctx): UCtx => ({ env: c.env, f: c.f, now: c.now });
const nowOf = (c: Ctx) => c.now ?? new Date();

// ---------------------------------------------------------------- /suggest
const CITY_RU: Record<City, string> = { parma: "Парма", milano: "Милан", bologna: "Болонья" };
const STEPS = ["city", "type", "title", "date", "time", "place", "price", "link", "desc", "preview"] as const;
type Step = (typeof STEPS)[number];
type State = { step: Step; data: Record<string, unknown>; chat: number; mid: number | null; at: number };
const KEY = (id: number) => `sg:${id}`;
const TTL_MS = 30 * 60_000;
const CANCEL: Button = { text: "Отменить", callback_data: "sg:x" };

function priceLine(p: Submission["price"]) {
  return p === null ? "не указана" : p.kind === "free" ? "бесплатно" : `€${p.amount}`;
}

function screen(st: State, today: string, notice?: string): { text: string; buttons: Button[][] } {
  const n = STEPS.indexOf(st.step) + 1;
  const head = `<b>Предложить событие</b> · шаг ${n} из ${STEPS.length}${notice ? `\n⚠️ ${esc(notice)}` : ""}\n\n`;
  const d = st.data;
  switch (st.step) {
    case "city":
      return { text: head + "В каком городе?", buttons: [CITIES.map((c) => ({ text: CITY_RU[c], callback_data: `sg:c:${c}` })), [CANCEL]] };
    case "type": {
      const rows: Button[][] = [];
      for (let i = 0; i < SUBMIT_TYPES.length; i += 2) rows.push(SUBMIT_TYPES.slice(i, i + 2).map((t) => ({ text: t.label, callback_data: `sg:t:${t.id}` })));
      return { text: head + "Какой тип события?", buttons: [...rows, [CANCEL]] };
    }
    case "title":
      return { text: head + "Название? (3–80 символов)", buttons: [[CANCEL]] };
    case "date": {
      const days: Button[] = [];
      for (let i = 0; i < 7; i++) {
        const k = addDays(today, i);
        days.push({ text: `${weekdayShort(parseRomeDay(k))} ${k.slice(8)}.${k.slice(5, 7)}`, callback_data: `sg:d:${k}` });
      }
      return { text: head + "Дата? Выберите день или напишите ДД.ММ (до 180 дней вперёд).", buttons: [days.slice(0, 4), days.slice(4), [CANCEL]] };
    }
    case "time":
      return {
        text: head + "Время? Выберите или напишите ЧЧ:ММ.",
        buttons: [[18, 19, 20, 21].map((h) => ({ text: `${h}:00`, callback_data: `sg:tm:${h}00` })), [{ text: "Без времени", callback_data: "sg:tm:-" }], [CANCEL]],
      };
    case "place":
      return { text: head + "Название места? (2–80 символов)", buttons: [[CANCEL]] };
    case "price":
      return { text: head + "Цена? Напишите число (например 12) или нажмите кнопку.", buttons: [[{ text: "Бесплатно", callback_data: "sg:p:free" }, { text: "Пропустить", callback_data: "sg:p:-" }], [CANCEL]] };
    case "link":
      return { text: head + "Ссылка? Только https://…", buttons: [[{ text: "Пропустить", callback_data: "sg:l:-" }], [CANCEL]] };
    case "desc":
      return { text: head + "Описание? (до 300 символов)", buttons: [[{ text: "Пропустить", callback_data: "sg:s:-" }], [CANCEL]] };
    default: {
      const v = validateSubmission(d, new Date(parseRomeDay(today).getTime() + 12 * 3600_000));
      const s = v.ok ? v.value : null;
      const lines = s
        ? [
            "<b>Проверьте событие</b>",
            `<b>${esc(s.title)}</b>`,
            `Тип: ${esc(activityLabelOf(s.type))}`,
            `Город: ${CITY_RU[s.city]}`,
            `Когда: ${dayMonth(parseRomeDay(s.date))}${s.time ? " " + s.time : ""}`,
            `Место: ${esc(s.place)}`,
            `Цена: ${priceLine(s.price)}`,
            s.link ? `Ссылка: ${esc(s.link)}` : null,
            s.description ? esc(s.description) : null,
            "",
            "После проверки модератором оно появится в афише с пометкой «👥 от участников».",
          ].filter((x) => x !== null)
        : ["Что-то не так с данными, начните заново: /suggest"];
      return { text: lines.join("\n"), buttons: [[{ text: "Отправить", callback_data: "sg:go" }, CANCEL]] };
    }
  }
}

async function render(c: Ctx, userId: number, st: State, notice?: string) {
  const { text, buttons } = screen(st, romeDate(nowOf(c)), notice);
  st.at = nowOf(c).getTime();
  if (st.mid) {
    const r = await editMessage(st.chat, st.mid, text, c.env, c.f, buttons);
    if (r.ok || /not modified/i.test(r.description)) return void (await setState(c.db, KEY(userId), st));
  }
  const r = await sendMessage(st.chat, text, buttons, c.env, c.f);
  if (r.ok) st.mid = r.result.message_id;
  await setState(c.db, KEY(userId), st);
}

const loadState = async (c: Ctx, userId: number): Promise<State | null> => {
  const st = await getState<State>(c.db, KEY(userId));
  if (!st) return null;
  if (nowOf(c).getTime() - st.at > TTL_MS) {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [KEY(userId)]);
    return null;
  }
  return st;
};
const nextStep = (st: State) => {
  st.step = STEPS[STEPS.indexOf(st.step) + 1];
};

async function startSuggest(c: Ctx, userId: number, chat: number) {
  if ((await getAuthor(c.db, userId)).banned) return void (await sendMessage(chat, "Вы не можете предлагать события.", undefined, c.env, c.f));
  const st: State = { step: "city", data: {}, chat, mid: null, at: nowOf(c).getTime() };
  await render(c, userId, st);
}

// Applies one answer (typed or from a button) to the current step. Returns an error text, or null when accepted.
function apply(st: State, value: string, c: Ctx): string | null {
  const today = romeDate(nowOf(c));
  switch (st.step) {
    case "title": {
      const r = checkTitle(value);
      if (!r.ok) return r.error;
      st.data.title = r.value;
      return null;
    }
    case "date": {
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : (() => { const d = parseDay(value, today); return d && d.kind === "day" ? d.date : null; })();
      const r = checkDate(iso ?? "", nowOf(c));
      if (!r.ok) return iso ? r.error : "Не понял дату. Напишите ДД.ММ, например 24.12";
      st.data.date = r.value;
      return null;
    }
    case "time": {
      if (value === "-") {
        st.data.time = null;
        return null;
      }
      const r = checkTime(/^\d{4}$/.test(value) ? `${value.slice(0, 2)}:${value.slice(2)}` : value);
      if (!r.ok) return r.error;
      st.data.time = r.value;
      return null;
    }
    case "place": {
      const r = checkPlace(value);
      if (!r.ok) return r.error;
      st.data.place = r.value;
      return null;
    }
    case "price": {
      const r = checkPrice(value === "-" ? null : value);
      if (!r.ok) return r.error;
      st.data.price = r.value;
      return null;
    }
    case "link": {
      const r = checkLink(value === "-" ? null : value);
      if (!r.ok) return r.error;
      st.data.link = r.value;
      return null;
    }
    case "desc": {
      const r = checkDescription(value === "-" ? null : value);
      if (!r.ok) return r.error;
      st.data.description = r.value;
      return null;
    }
    default:
      return "Выберите вариант кнопкой";
  }
}

async function advanceWith(c: Ctx, userId: number, st: State, value: string) {
  const err = apply(st, value, c);
  if (err) return render(c, userId, st, err);
  nextStep(st);
  return render(c, userId, st);
}

export async function handleSuggestText(m: Msg, c: Ctx): Promise<boolean> {
  const userId = m.from?.id;
  if (!userId || m.chat.type !== "private" || !m.text) return false;
  const st = await loadState(c, userId);
  if (!st) return false;
  if (["city", "type", "preview"].includes(st.step)) return false; // button steps: free text goes to the public handler
  if (m.message_id) tg("deleteMessage", { chat_id: m.chat.id, message_id: m.message_id }, c.env, c.f).catch(() => {}); // keep the chat to one message
  await advanceWith(c, userId, st, m.text.trim());
  return true;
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
  const lines = list.map((e) => `${e.statusLabel} · <b>${esc(e.title)}</b>\n   ${dayMonth(new Date(e.startAt))}${e.allDay ? "" : " " + romeTime(new Date(e.startAt))} · ${esc(e.place)}${e.status === "rejected" && e.note ? `\n   Причина: ${esc(e.note)}` : ""}`);
  const buttons: Button[][] = list.filter((e) => e.upcoming && ["needs_review", "ok"].includes(e.status)).slice(0, 8).map((e) => [{ text: `Отменить: ${e.title.slice(0, 30)}`, callback_data: `my:c:${e.id}` }]);
  await sendMessage(chat, `<b>Мои события</b>\n\n${lines.join("\n")}`, buttons.length ? buttons : undefined, c.env, c.f);
}

export async function handleSuggestCallback(cb: Cb, c: Ctx): Promise<void> {
  const ack = (t?: string) => answerCallback(cb.id, t, c.env, c.f);
  const data = cb.data ?? "";
  const userId = cb.from.id;
  if (cb.from.is_bot) return void (await ack());

  if (data.startsWith("my:c:")) {
    const r = await cancelOwn(c.db, data.slice(5), userId, nowOf(c)); // only the author's own event matches
    await ack(r.ok ? (r.changed ? "Отменено" : "Уже отменено") : r.error);
    if (r.ok && cb.message) await editMessage(cb.message.chat.id, cb.message.message_id, "Событие отменено. Список: /myevents", c.env, c.f);
    return;
  }

  const st = await loadState(c, userId);
  if (!st || !cb.message || cb.message.chat.id !== st.chat || (st.mid && cb.message.message_id !== st.mid)) {
    return void (await ack("Эта форма устарела. Начните заново: /suggest"));
  }
  await ack();
  if (data === "sg:x") {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [KEY(userId)]);
    await editMessage(st.chat, st.mid ?? cb.message.message_id, "Отменено.", c.env, c.f);
    return;
  }
  const [, kind, val] = data.split(":");
  if (kind === "c" && st.step === "city" && CITIES.includes(val as City)) { st.data.city = val; nextStep(st); return render(c, userId, st); }
  if (kind === "t" && st.step === "type" && isActivityId(val)) { st.data.type = val as ActivityId; nextStep(st); return render(c, userId, st); }
  if (kind === "d" && st.step === "date") return advanceWith(c, userId, st, val);
  if (kind === "tm" && st.step === "time") return advanceWith(c, userId, st, val);
  if (kind === "p" && st.step === "price") return advanceWith(c, userId, st, val === "free" ? "бесплатно" : "-");
  if (kind === "l" && st.step === "link") return advanceWith(c, userId, st, "-");
  if (kind === "s" && st.step === "desc") return advanceWith(c, userId, st, "-");
  if (data === "sg:go" && st.step === "preview") {
    await c.db.query("DELETE FROM app_state WHERE key = $1", [KEY(userId)]); // a second click finds no form: no double submit
    const r = await submitEvent(c.db, userId, st.data, uctx(c));
    const text = r.ok ? (r.status === "ok" ? "Опубликовано! Спасибо 🙌" : "Отправлено на проверку. Напишу, когда модератор решит. Статус: /myevents") : `Не отправлено: ${esc(r.error)}`;
    await editMessage(st.chat, st.mid ?? cb.message.message_id, text, c.env, c.f);
    return;
  }
  // a stale button for another step: show the current screen again
  return render(c, userId, st);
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
  const title = card ? `<b>${esc(card.title)}</b>` : "событие";

  if (action === "ok") {
    const r = await approveEvent(c.db, id);
    await ack(r.changed ? "Одобрено" : "Уже обработано");
    if (!r.changed) return;
    await edit(`✅ Одобрено: ${title}`);
    await dm(r.authorId, `✅ Ваше событие «${esc(r.title)}» одобрено и опубликовано. Спасибо!`, uctx(c));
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
    await sendMessage(chat, `Правка: ${title}\nПришлите «поле: значение», где поле — название, дата, время, место, цена, ссылка, описание. «готово» — закончить.`, undefined, c.env, c.f);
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
  if (r.changed) await dm(r.authorId, `❌ Событие «${esc(r.title)}» не прошло проверку.${reason ? `\nПричина: ${esc(reason)}` : ""}`, uctx(c));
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
export const USER_ADMIN_COMMANDS = ["/pending", "/trust", "/untrust", "/ban", "/unban"] as const;

export async function handleUserAdminCommand(cmd: string, text: string, chat: number, c: Ctx): Promise<void> {
  const say = (t: string, b?: Button[][]) => sendMessage(chat, t, b, c.env, c.f);
  if (cmd === "/pending") {
    const { rows, total } = await pendingEvents(c.db);
    if (!rows.length) return void (await say("Нет событий на проверке."));
    await say(`На проверке: ${total}${total > rows.length ? ` (показаны ${rows.length})` : ""}`);
    for (const r of rows) await say(cardText(r), reviewButtons(r.id));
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
