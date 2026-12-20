// Builds and applies the bot's Telegram setup (commands per scope, descriptions, optional menu button).
import { tg } from "../events/tg.ts";
import type { Env } from "../events/types.ts";
import { COMMANDS, hasHandler, WEBHOOK_HANDLERS, type CommandDef, type Handlers } from "./commands.ts";
import { BOT_DESCRIPTION, BOT_SHORT_DESCRIPTION, MENU_BUTTON_LABEL } from "./profile.ts";

export type Call = { label: string; method: string; body: Record<string, unknown> };
export type PlanOpts = { menuButton?: boolean; appUrl?: string; adminOnly?: boolean };
export type Plan = { calls: Call[]; warnings: string[] };

const NAME_RE = /^[a-z][a-z0-9_]{0,31}$/; // Telegram: 1-32 chars, lowercase letters, digits, underscore
const toMenu = (list: CommandDef[]) => list.map((c) => ({ command: c.name, description: c.description }));

export function buildPlan(env: Env, opts: PlanOpts = {}, registry: CommandDef[] = COMMANDS, handlers: Handlers = WEBHOOK_HANDLERS): Plan {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const c of registry) {
    if (!NAME_RE.test(c.name)) errors.push(`/${c.name}: invalid command name`);
    if (c.description.length < 1 || c.description.length > 256) errors.push(`/${c.name}: description must be 1-256 characters`);
    if (seen.has(c.name)) errors.push(`/${c.name}: listed twice`);
    seen.add(c.name);
    if (!hasHandler(c, handlers)) errors.push(`/${c.name}: no handler in the webhook code`);
  }
  const publicList = registry.filter((c) => c.kind === "public");
  const adminList = registry.filter((c) => c.kind === "admin");
  const adminNames = new Set([...adminList.map((c) => c.name), ...handlers.admin]);
  for (const c of publicList) if (adminNames.has(c.name)) errors.push(`/${c.name}: admin command in the public scope`);
  if (errors.length) throw new Error(`Refusing to register commands:\n  ${errors.join("\n  ")}`);

  const warnings: string[] = [];
  // adminOnly: touch nothing but the admin chat's menu (the public menu, descriptions and menu button stay exactly as they are in Telegram)
  const calls: Call[] = opts.adminOnly ? [] : [{ label: "commands (everybody)", method: "setMyCommands", body: { commands: toMenu(publicList), scope: { type: "default" } } }];
  const admin = (env.ADMIN_TELEGRAM_ID ?? "").trim();
  if (/^\d+$/.test(admin)) {
    calls.push({ label: "commands (admin chat)", method: "setMyCommands", body: { commands: toMenu([...publicList, ...adminList]), scope: { type: "chat", chat_id: Number(admin) } } });
  } else warnings.push(admin ? "ADMIN_TELEGRAM_ID is not a number: admin menu skipped" : "ADMIN_TELEGRAM_ID is not set: admin menu skipped");
  if (opts.adminOnly) return { calls, warnings };
  calls.push({ label: "description", method: "setMyDescription", body: { description: BOT_DESCRIPTION } });
  calls.push({ label: "short description", method: "setMyShortDescription", body: { short_description: BOT_SHORT_DESCRIPTION } });
  if (opts.menuButton) {
    const url = (opts.appUrl ?? env.APP_URL ?? "").trim();
    if (!/^https:\/\/[^\s/]+/.test(url)) throw new Error("--menu-button needs an https:// app URL: set APP_URL or pass --app-url https://<host>");
    calls.push({ label: "menu button", method: "setChatMenuButton", body: { menu_button: { type: "web_app", text: MENU_BUTTON_LABEL, web_app: { url } } } });
  }
  return { calls, warnings };
}

export type Result = { label: string; ok: boolean; detail?: string };

/** Applies the plan (or prints it when dry). Returns the text to print and the exit code. */
export async function runSetup(plan: Plan, o: { dry: boolean; env: Env; f?: typeof fetch }): Promise<{ lines: string[]; code: number; results: Result[] }> {
  const lines = plan.warnings.map((w) => `warning: ${w}`);
  const results: Result[] = [];
  if (o.dry) {
    for (const c of plan.calls) lines.push(`[dry] ${c.method} (${c.label})\n${JSON.stringify(c.body, null, 2)}`);
    lines.push(`dry run: ${plan.calls.length} call(s) not sent`);
    return { lines, code: 0, results };
  }
  if (!(o.env.TELEGRAM_BOT_TOKEN ?? "").trim()) {
    lines.push("TELEGRAM_BOT_TOKEN is not set (put it in .env.local or the environment). Nothing was sent. Use --dry to preview.");
    return { lines, code: 1, results };
  }
  for (const c of plan.calls) {
    const r = await tg(c.method, c.body, o.env, o.f);
    const token = (o.env.TELEGRAM_BOT_TOKEN ?? "").trim();
    results.push(r.ok ? { label: c.label, ok: true } : { label: c.label, ok: false, detail: r.description.split(token).join("***") });
  }
  lines.push("summary:");
  for (const r of results) lines.push(`  ${r.ok ? "ok    " : "FAILED"} ${r.label}${r.detail ? `: ${r.detail}` : ""}`);
  return { lines, code: results.every((r) => r.ok) ? 0 : 1, results };
}
