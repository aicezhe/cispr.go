// The public /events flow: city -> day -> type -> result, all in ONE edited message with inline buttons.
//  - the city is ALWAYS asked (the last used one is listed first with a "·", nothing is selected for you)
//  - "back" buttons clear one choice and keep the other two; after a choice the first missing step is shown, or the result
//  - all choices live in app_state under the message that carries the buttons (fl:<chat>:<message id>), so an old message
//    or an expired state answers "Меню устарело, нажми /events"
// Callback data (all < 64 bytes):  f:c:<city>  f:d:<today|tomorrow|weekend|week|cal|YYYY-MM-DD>  f:m:<YYYY-MM>  f:t:<all|type>
//                                  f:b:<c|d|t>  f:g:<pl|b|gb|group|all>  f:p  f:sg  f:new  f:x
import { MONTHS, WEEKDAYS, canShift, dayState, monthGrid, parseKey, shiftMonth } from "../lib/calendar.ts";
import { getState, setState, type Db, type Queryable } from "./db.ts";
import { HELP_TEXT, allowQuery, answerDay } from "./answer.ts";
import { CITY_NOMINATIVE, esc } from "./format.ts";
import { addDays, dayOf, parseEventsQuery, parseMessage, weekDates, weekendDates, type Day, type FlowQuery, type TypeChoice } from "./query.ts";
import { handleSuggestCommand } from "./suggest.ts";
import { answerCallback, editMessage, sendMessage, type Button } from "./tg.ts";
import { romeDate } from "./time.ts";
import { SUBMIT_TYPES, isActivityId } from "./typeMap.ts";
import { inlinePlaceRows, isGroupKey, isPlaceType, isPlacesState, placesView, stateAfter, type PlacesView } from "../places/list.ts";
import { editPlain, sendPlain, tg } from "./tg.ts";
import { scrub } from "./guard.ts";
import { logUsage } from "../analytics/usage.ts";
import { CITIES, type City, type Env } from "./types.ts";

export const FLOW_DAYS_AHEAD = 60; // the date picker offers today .. today + 60 days
const TTL_MS = 30 * 60_000;
export const STALE = "Меню устарело, нажми /events";

export type Ctx = { db: Db; env: Env; f?: typeof fetch; now?: Date };
export type FlowState = { city: City | null; day: Day | null; type: TypeChoice | null; cal: string | null; at: number; page?: number; group?: string | null };
type CbMsg = { chat: { id: number }; message_id: number };
type Cb = { id: string; from: { id: number; is_bot?: boolean }; data?: string; message?: CbMsg };
type Msg = { chat: { id: number; type?: string }; from?: { id: number; is_bot?: boolean }; sender_chat?: unknown; text?: string; message_id?: number };
export type PublicUpdate = { message?: Msg; callback_query?: Cb };

const KEY = (chat: number, mid: number) => `fl:${chat}:${mid}`;
const nowOf = (c: Ctx) => c.now ?? new Date();

// ---- saved city: only orders the buttons
export async function getPrefCity(q: Queryable, userId: number): Promise<City | null> {
  const r = await q.query("SELECT city FROM bot_user_prefs WHERE telegram_id = $1", [userId]);
  return (r.rows[0]?.city as City | undefined) ?? null;
}
export const savePrefCity = (q: Queryable, userId: number, city: City) =>
  q.query("INSERT INTO bot_user_prefs (telegram_id, city) VALUES ($1, $2) ON CONFLICT (telegram_id) DO UPDATE SET city = EXCLUDED.city, updated_at = now()", [userId, city]);
export const forgetPrefs = (q: Queryable, userId: number) => q.query("DELETE FROM bot_user_prefs WHERE telegram_id = $1", [userId]);

// ---- screens
const back = (to: "c" | "d" | "t", text: string): Button[] => [{ text, callback_data: `f:b:${to}` }];

export type CalPrefix = { month: string; day: string; noop: string };
const FLOW_CAL: CalPrefix = { month: "f:m:", day: "f:d:", noop: "f:x" };
/** The month grid of the date picker (month header, weekdays, days). Shared by the flow and /suggest; only the callback prefixes and the horizon differ. */
export function calendarRows(month: string, today: string, p: CalPrefix = FLOW_CAL, days = FLOW_DAYS_AHEAD): Button[][] {
  const { y, m } = parseKey(`${month}-01`);
  const noop = (text: string): Button => ({ text, callback_data: p.noop });
  const prev = shiftMonth(y, m, -1);
  const next = shiftMonth(y, m, 1);
  const ym = (p: { y: number; m: number }) => `${p.y}-${String(p.m).padStart(2, "0")}`;
  const can = (d: number) => canShift(y, m, d, today, days);
  const rows: Button[][] = [
    [can(-1) ? { text: "‹", callback_data: `${p.month}${ym(prev)}` } : noop(" "), noop(`${MONTHS[m - 1]} ${y}`), can(1) ? { text: "›", callback_data: `${p.month}${ym(next)}` } : noop(" ")],
    WEEKDAYS.map((w) => noop(w)),
  ];
  const cells = monthGrid(y, m);
  for (let i = 0; i < cells.length; i += 7) {
    rows.push(cells.slice(i, i + 7).map((k) => (!k ? noop(" ") : dayState(k, today, days) === "ok" ? { text: String(parseKey(k).d), callback_data: `${p.day}${k}` } : noop("·"))));
  }
  return rows;
}
export function calendarScreen(month: string, today: string): { text: string; buttons: Button[][] } {
  return { text: "Выберите дату (сегодня и ближайшие 60 дней).", buttons: [...calendarRows(month, today), back("d", "‹ Назад")] };
}

export function screenFor(st: FlowState, pref: City | null, today: string): { view: "city" | "day" | "cal" | "type" | "result"; text: string; buttons: Button[][] } {
  if (!st.city) {
    const order = pref ? [pref, ...CITIES.filter((x) => x !== pref)] : CITIES;
    return {
      view: "city",
      text: "В каком городе ищем?",
      buttons: [order.map((c) => ({ text: CITY_NOMINATIVE[c], callback_data: `f:c:${c}` }))],
    };
  }
  if (!st.day) {
    if (st.cal) return { view: "cal", ...calendarScreen(st.cal, today) };
    return {
      view: "day",
      text: `${CITY_NOMINATIVE[st.city]}. Какой день?`,
      buttons: [
        [{ text: "Сегодня", callback_data: "f:d:today" }, { text: "Завтра", callback_data: "f:d:tomorrow" }],
        [{ text: "На неделю", callback_data: "f:d:week" }, { text: "Задать дату", callback_data: "f:d:cal" }],
        back("c", "‹ Другой город"),
      ],
    };
  }
  if (!st.type) {
    const rows: Button[][] = [[{ text: "Все", callback_data: "f:t:all" }]];
    for (let i = 0; i < SUBMIT_TYPES.length; i += 2) rows.push(SUBMIT_TYPES.slice(i, i + 2).map((t) => ({ text: t.label, callback_data: `f:t:${t.id}` })));
    rows.push(back("d", "‹ Другой день"));
    return { view: "type", text: `${CITY_NOMINATIVE[st.city]}. Что ищем?`, buttons: rows };
  }
  return { view: "result", text: "", buttons: [] };
}

// A type with places (src/places/list.ts): the usual answer stays the default and gets one extra button that opens the places.
async function placesFor(c: Ctx, st: FlowState): Promise<PlacesView | null> {
  if (!st.city || !isPlaceType(st.type) || !isPlacesState(st.group)) return null;
  return placesView(c.db, st.city, st.type, st.group, st.page ?? 0, c.env);
}
const withPlacesButton = async (c: Ctx, st: FlowState, buttons: Button[][]): Promise<Button[][]> =>
  st.city && isPlaceType(st.type) ? [...(await inlinePlaceRows(c.db, st.city, st.type, c.env)), ...buttons] : buttons;

// ---- rendering: edits the message that carries the menu; a long result goes out as several messages, the last one holds the buttons
async function show(c: Ctx, chat: number, mid: number | null, st: FlowState, userId: number): Promise<void> {
  const now = nowOf(c);
  const today = romeDate(now);
  const pref = st.city ? null : await getPrefCity(c.db, userId);
  st.at = now.getTime();
  let messages: string[];
  let buttons: Button[][];
  const s = screenFor(st, pref, today);
  const places = s.view === "result" ? await placesFor(c, st) : null;
  if (places) {
    if ((st.page ?? 0) === 0 && st.city && st.type) await logUsage(c.db, userId, "places_list_opened", { city: st.city, kind: st.type }); // opening, not paging
    messages = places.messages;
    buttons = places.buttons;
  } else if (s.view === "result") {
    const a = await answerDay(c.db, st.city!, st.day!, c.env, today, st.type, st.page ?? 0);
    messages = a.messages;
    buttons = await withPlacesButton(c, st, a.buttons);
    // "nothing in the base" right above a button that opens a list reads as a contradiction: say what the button holds
    if (a.empty && buttons.length > a.buttons.length) messages = messages.map((m) => m.replace(/ событий в базе нет\.$/, " событий нет, но есть постоянные данные:"));
  } else {
    messages = [s.text];
    buttons = s.buttons;
  }
  const last = messages.length - 1;
  let carrier = mid;
  for (let i = 0; i < messages.length; i++) {
    const btn = i === last ? buttons : undefined;
    // Telegram's refusals are never silent: logged with the reason, then retried as plain text (no HTML, no URL buttons).
    const send = async () => {
      let sent = await sendMessage(chat, messages[i], btn, c.env, c.f);
      if (!sent.ok) {
        console.error(scrub(`[bot] flow sendMessage rejected by Telegram (${sent.code}): ${sent.description}; retrying as plain text`, c.env));
        sent = await sendPlain(chat, messages[i], btn, c.env, c.f);
        if (!sent.ok) console.error(scrub(`[bot] flow plain sendMessage also rejected (${sent.code}): ${sent.description}`, c.env));
      }
      return sent;
    };
    if (i === 0 && mid) {
      let r = await editMessage(chat, mid, messages[0], c.env, c.f, btn); // "message is not modified" is harmless
      if (!r.ok && !/not modified/i.test(r.description)) {
        console.error(scrub(`[bot] flow editMessageText rejected by Telegram (${r.code}): ${r.description}; retrying as plain text`, c.env));
        r = await editPlain(chat, mid, messages[0], c.env, c.f, btn);
      }
      if (r.ok || /not modified/i.test(r.description)) {
        if (i === last) carrier = mid;
      } else {
        const sent = await send();
        if (sent.ok && i === last) carrier = sent.result.message_id;
      }
    } else {
      const sent = await send();
      if (sent.ok && i === last) carrier = sent.result.message_id;
    }
  }
  if (carrier) {
    await setState(c.db, KEY(chat, carrier), st);
    if (mid && carrier !== mid) await c.db.query("DELETE FROM app_state WHERE key = $1", [KEY(chat, mid)]);
  }
  if (Math.random() < 0.02) await c.db.query("DELETE FROM app_state WHERE key LIKE 'fl:%' AND updated_at < now() - interval '2 days'");
}

export async function startFlow(c: Ctx, chat: number, userId: number, q: FlowQuery, mid: number | null = null): Promise<void> {
  await show(c, chat, mid, { city: q.city, day: q.day, type: q.type, cal: null, at: 0 }, userId);
}

// ---- callbacks
export async function handleFlowCallback(cb: Cb, c: Ctx): Promise<void> {
  const ack = (t?: string) => answerCallback(cb.id, t, c.env, c.f);
  const now = nowOf(c);
  const today = romeDate(now);
  const data = cb.data ?? "";
  if (cb.from.is_bot || !cb.message) return void (await ack());
  if (!(await allowQuery(c.db, cb.from.id, now))) return void (await ack()); // silent above 10 a minute
  const { chat, message_id: mid } = { chat: cb.message.chat.id, message_id: cb.message.message_id };

  if (data === "f:x") return void (await ack());
  if (data === "f:new") {
    await ack();
    return startFlow(c, chat, cb.from.id, { city: null, day: null, type: null }, mid);
  }
  const st = await getState<FlowState>(c.db, KEY(chat, mid));
  if (!st || now.getTime() - st.at > TTL_MS) return void (await ack(STALE));

  const [, kind, val] = data.split(":");
  if (data === "f:p") {
    // «Показать ещё»: the next cards come as a new message; the old one loses its button
    if (!st.city || !st.day) return void (await ack(STALE));
    await ack();
    st.page = (st.page ?? 0) + 1;
    const pl = await placesFor(c, st);
    const a = pl ?? (await answerDay(c.db, st.city, st.day, c.env, today, st.type, st.page));
    await tg("editMessageReplyMarkup", { chat_id: chat, message_id: mid, reply_markup: { inline_keyboard: [] } }, c.env, c.f);
    let carrier = mid;
    for (let i = 0; i < a.messages.length; i++) {
      const sent = await sendMessage(chat, a.messages[i], i === a.messages.length - 1 ? a.buttons : undefined, c.env, c.f);
      if (sent.ok) carrier = sent.result.message_id;
      else {
        console.error(scrub(`[bot] flow sendMessage rejected by Telegram (${sent.code}): ${sent.description}; retrying as plain text`, c.env));
        const plain = await sendPlain(chat, a.messages[i], i === a.messages.length - 1 ? a.buttons : undefined, c.env, c.f);
        if (plain.ok) carrier = plain.result.message_id;
      }
    }
    st.at = now.getTime();
    await setState(c.db, KEY(chat, carrier), st);
    return;
  }
  st.page = 0;
  if (data === "f:sg") {
    await ack();
    if (chat < 0) return void (await sendMessage(chat, "Предложить место можно в личных сообщениях: напишите мне /suggest", undefined, c.env, c.f));
    return handleSuggestCommand("suggest", { chat: { id: chat, type: "private" }, from: { id: cb.from.id } }, c);
  }
  if (kind === "c" && CITIES.includes(val as City)) {
    st.city = val as City;
    await savePrefCity(c.db, cb.from.id, st.city); // only used to list this city first next time
  } else if (kind === "d" && val === "cal") {
    st.cal = today.slice(0, 7);
  } else if (kind === "d" && /^(today|tomorrow|weekend|week)$/.test(val ?? "")) {
    st.day = val === "today" ? dayOf(today, today) : val === "tomorrow" ? dayOf(addDays(today, 1), today) : val === "weekend" ? { kind: "weekend", dates: weekendDates(today) } : { kind: "week", dates: weekDates(today) };
    st.cal = null;
  } else if (kind === "d" && /^\d{4}-\d{2}-\d{2}$/.test(val ?? "")) {
    if (dayState(val, today, FLOW_DAYS_AHEAD) !== "ok") return void (await ack("Эта дата недоступна"));
    st.day = dayOf(val, today);
    st.cal = null;
  } else if (kind === "m" && /^\d{4}-\d{2}$/.test(val ?? "")) {
    const { y, m } = parseKey(`${val}-01`);
    const t = parseKey(today);
    const idx = y * 12 + m;
    const last = parseKey(addDays(today, FLOW_DAYS_AHEAD));
    if (idx < t.y * 12 + t.m || idx > last.y * 12 + last.m) return void (await ack());
    st.cal = val;
  } else if (kind === "t" && (val === "all" || isActivityId(val))) {
    st.type = val as TypeChoice;
    st.group = null;
  } else if (kind === "g" && st.type && isGroupKey(st.type, val ?? "", c.env)) {
    st.group = stateAfter(val!); // the page restarts (st.page = 0 above)
  } else if (kind === "b" && (val === "c" || val === "d" || val === "t")) {
    // one step back: that choice is cleared, the other two stay
    if (val === "c") st.city = null;
    if (val === "d") {
      st.day = null;
      st.cal = null;
    }
    if (val === "t") { st.type = null; st.group = null; }
    if (val === "c") st.group = null;
  } else return void (await ack());
  await ack();
  await show(c, chat, mid, st, cb.from.id);
}

// ---- messages: /events, /today /tomorrow /weekend, free text, /forget, help
export async function handlePublic(u: PublicUpdate, c: Ctx): Promise<void> {
  const now = nowOf(c);
  const today = romeDate(now);
  const cb = u.callback_query;
  if (cb) {
    if (cb.data?.startsWith("f:")) return handleFlowCallback(cb, c);
    return void (await answerCallback(cb.id, STALE, c.env, c.f)); // old buttons (q:...) from before the flow
  }
  const m = u.message;
  if (!m?.text || !m.from || m.from.is_bot || m.sender_chat || m.chat.type === "channel") return; // bots and channels are ignored
  const ctx = { chatType: m.chat.type as "private" | "group" | "supergroup", botUsername: c.env.BOT_USERNAME, today };
  const parsed = parseMessage(m.text, ctx);
  if (parsed.action === "ignore" || parsed.action === "flow") return; // /suggest and /myevents are routed by handleUpdate
  if (!(await allowQuery(c.db, m.from.id, now))) return; // silent above 10 a minute
  if (parsed.action === "forget") {
    await forgetPrefs(c.db, m.from.id);
    return void (await sendMessage(m.chat.id, "Готово: сохранённый город удалён.", undefined, c.env, c.f));
  }
  if (parsed.action === "help") {
    if (/^\/start\b/i.test(m.text)) await logUsage(c.db, m.from.id, "bot_start");
    return void (await sendMessage(m.chat.id, esc(HELP_TEXT), [[{ text: "Найти события", callback_data: "f:new" }]], c.env, c.f));
  }
  const q = parseEventsQuery(m.text, ctx) ?? { city: null, day: null, type: null };
  await startFlow(c, m.chat.id, m.from.id, q);
}

