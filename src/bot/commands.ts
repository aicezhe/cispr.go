// Single source of truth for the bot's commands. `npm run tg:commands` registers them (see setup.ts).
//  - public: in the menu for everybody (default scope)
//  - hidden: handled, but not shown in the menu (shortcuts, /start)
//  - admin: only in the admin's private chat menu; never in the default scope
// `handler` is computed from the webhook code: the lists exported by events/query.ts (public) and events/admin.ts (admin).
import { ADMIN_COMMANDS_HANDLED } from "../events/admin.ts";
import { PUBLIC_COMMANDS_HANDLED } from "../events/query.ts";

export type CommandKind = "public" | "hidden" | "admin" | "admin_hidden"; // admin_hidden: admin-only AND never in any menu
export type CommandDef = { name: string; description: string; kind: CommandKind };

export const COMMANDS: CommandDef[] = [
  // visible menu for everybody
  { name: "events", description: "Найти события", kind: "public" },
  { name: "suggest", description: "Предложить место", kind: "public" },
  { name: "myevents", description: "Мои события", kind: "public" },
  { name: "help", description: "Помощь", kind: "public" },
  // handled, but not in the menu: shortcuts start the /events flow with the day preselected
  { name: "today", description: "События сегодня", kind: "hidden" },
  { name: "tomorrow", description: "События завтра", kind: "hidden" },
  { name: "weekend", description: "События на выходных", kind: "hidden" },
  { name: "forget", description: "Забыть выбранный город", kind: "hidden" },
  { name: "start", description: "Приветствие и справка", kind: "hidden" },
  // admin chat only
  { name: "stats", description: "Статистика использования: /stats today|7d|30d|all (админ)", kind: "admin" },
  { name: "sources", description: "Источники событий (админ)", kind: "admin" },
  { name: "venues", description: "Площадки и выставки (админ)", kind: "admin" },
  { name: "venue", description: "Одна площадка по id или названию (админ)", kind: "admin" },
  { name: "pending", description: "События от участников на проверке (админ)", kind: "admin" },
  { name: "suggested", description: "Все предложения участников: одобрить, скрыть (админ)", kind: "admin" },
  { name: "trust", description: "Сделать автора доверенным: /trust id (админ)", kind: "admin" },
  { name: "untrust", description: "Снять доверие: /untrust id (админ)", kind: "admin" },
  { name: "ban", description: "Забанить автора: /ban id (админ)", kind: "admin" },
  { name: "unban", description: "Разбанить автора: /unban id (админ)", kind: "admin" },
  { name: "preview", description: "Превью дайджеста (админ)", kind: "admin" },
  { name: "addevent", description: "Добавить событие (админ)", kind: "admin" },
  { name: "cancel", description: "Отменить диалог (админ)", kind: "admin" },
  { name: "describe", description: "Описание события вручную: /describe id текст", kind: "admin_hidden" },
  { name: "redescribe", description: "Пересоздать описание моделью: /redescribe id", kind: "admin_hidden" },
  { name: "missing", description: "Чего не хватает у выставок и событий", kind: "admin_hidden" },
  { name: "setprice", description: "Цена события: /setprice id текст", kind: "admin_hidden" },
  { name: "setvenue", description: "Площадка события: /setvenue id название", kind: "admin_hidden" },
  { name: "addvenue", description: "Добавить клуб: /addvenue название | адрес | сайт | тип | флаги", kind: "admin_hidden" },
  { name: "priceinfo", description: "Откуда цена: /priceinfo id", kind: "admin_hidden" },
  { name: "reprice", description: "Перечитать цену по странице: /reprice id", kind: "admin_hidden" },
  { name: "describe_info", description: "Откуда описание: /describe_info id", kind: "admin_hidden" },
];

export type Handlers = { public: readonly string[]; admin: readonly string[] };
export const WEBHOOK_HANDLERS: Handlers = {
  public: PUBLIC_COMMANDS_HANDLED,
  admin: ADMIN_COMMANDS_HANDLED.map((c) => c.slice(1)),
};

export const hasHandler = (c: CommandDef, h: Handlers = WEBHOOK_HANDLERS): boolean =>
  (c.kind === "admin" || c.kind === "admin_hidden" ? h.admin : h.public).includes(c.name);

/** Rows for a human-readable table: name, kind, description, handler yes/no. */
export const commandTable = (list: CommandDef[] = COMMANDS, h: Handlers = WEBHOOK_HANDLERS) =>
  list.map((c) => ({ name: `/${c.name}`, kind: c.kind, description: c.description, handler: hasHandler(c, h) ? "yes" : "no" }));
