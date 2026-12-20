// npm run tg:commands [-- --dry] [-- --menu-button [--app-url https://host]]
// Sets up the bot in Telegram from src/bot/commands.ts and src/bot/profile.ts:
//  setMyCommands (default scope: public commands only), setMyCommands for the admin's chat (public + admin, needs ADMIN_TELEGRAM_ID),
//  setMyDescription, setMyShortDescription, and with --menu-button setChatMenuButton (web app at APP_URL, label "Открыть").
// --admin-only sets ONLY the admin chat's menu (public menu, descriptions and menu button are not touched).
// --dry prints what would be sent and calls nothing. The token is never printed.
import { buildPlan, runSetup } from "../src/bot/setup.ts";

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const val = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
let plan;
try {
  plan = buildPlan(process.env, { adminOnly: flag("admin-only"), menuButton: flag("menu-button"), appUrl: val("app-url") });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const out = await runSetup(plan, { dry: flag("dry"), env: process.env });
console.log(out.lines.join("\n"));
process.exitCode = out.code;
