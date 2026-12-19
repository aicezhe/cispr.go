// npm run tg:commands   registers the bot's command menu (Telegram setMyCommands). Run it once, and again whenever the lists change.
//  - everybody (default scope, private chats and groups): /events /tomorrow /weekend
//  - the admin's private chat: the same plus /sources /preview /addevent (needs ADMIN_TELEGRAM_ID)
import { tg } from "../src/events/tg.ts";

const PUBLIC = [
  { command: "events", description: "События сегодня (можно: /events милан 25.12)" },
  { command: "tomorrow", description: "События завтра" },
  { command: "weekend", description: "События на выходных" },
];
const ADMIN = [
  ...PUBLIC,
  { command: "sources", description: "Источники событий (админ)" },
  { command: "venues", description: "Площадки и выставки (админ)" },
  { command: "preview", description: "Превью дайджеста (админ)" },
  { command: "addevent", description: "Добавить событие (админ)" },
];

const a = await tg("setMyCommands", { commands: PUBLIC });
console.log(a.ok ? "public commands set" : `public commands failed: ${a.description}`);
if (process.env.ADMIN_TELEGRAM_ID) {
  const b = await tg("setMyCommands", { commands: ADMIN, scope: { type: "chat", chat_id: Number(process.env.ADMIN_TELEGRAM_ID) } });
  console.log(b.ok ? "admin commands set" : `admin commands failed: ${b.description}`);
} else console.log("ADMIN_TELEGRAM_ID is not set: admin menu skipped");
if (!a.ok) process.exitCode = 1;
