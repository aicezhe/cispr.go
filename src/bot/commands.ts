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
  { name: "events", description: "События сегодня (можно: /events милан 25.12)", kind: "public" },
  { name: "tomorrow", description: "События завтра", kind: "public" },
  { name: "weekend", description: "События на выходных", kind: "public" },
  { name: "suggest", description: "Предложить событие в афишу", kind: "public" },
  { name: "myevents", description: "Мои предложенные события", kind: "public" },
  { name: "today", description: "События сегодня", kind: "hidden" },
  { name: "start", description: "Приветствие и справка", kind: "hidden" },
  { name: "help", description: "Что умеет бот", kind: "hidden" },
  { name: "sources", description: "Источники событий (админ)", kind: "admin" },
  { name: "venues", description: "Площадки и выставки (админ)", kind: "admin" },
  { name: "venue", description: "Одна площадка по id или названию (админ)", kind: "admin" },
  { name: "pending", description: "События от участников на проверке (админ)", kind: "admin" },
  { name: "trust", description: "Сделать автора доверенным: /trust id (админ)", kind: "admin" },
  { name: "untrust", description: "Снять доверие: /untrust id (админ)", kind: "admin" },
  { name: "ban", description: "Забанить автора: /ban id (админ)", kind: "admin" },
  { name: "unban", description: "Разбанить автора: /unban id (админ)", kind: "admin" },
  { name: "preview", description: "Превью дайджеста (админ)", kind: "admin" },
  { name: "addevent", description: "Добавить событие (админ)", kind: "admin" },
  { name: "cancel", description: "Отменить диалог (админ)", kind: "admin" },
  { name: "describe", description: "Описание события вручную: /describe id текст", kind: "admin_hidden" },
  { name: "redescribe", description: "Пересоздать описание моделью: /redescribe id", kind: "admin_hidden" },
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
