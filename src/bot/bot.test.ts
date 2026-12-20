import assert from "node:assert/strict";
import { test } from "node:test";
import { ADMIN_COMMANDS_HANDLED } from "../events/admin.ts";
import { parseMessage, PUBLIC_COMMANDS_HANDLED } from "../events/query.ts";
import { COMMANDS, commandTable, hasHandler, type CommandDef } from "./commands.ts";
import { BOT_DESCRIPTION, BOT_SHORT_DESCRIPTION } from "./profile.ts";
import { buildPlan, runSetup } from "./setup.ts";

const TOKEN = "123456:SECRET-TOKEN-VALUE";
const ENV = { TELEGRAM_BOT_TOKEN: TOKEN, ADMIN_TELEGRAM_ID: "42" };
const ctx = { chatType: "private" as const, today: "2026-12-19" };

test("every registered command has a handler in the webhook code", () => {
  for (const c of COMMANDS) assert.equal(hasHandler(c), true, `/${c.name}`);
  assert.ok(commandTable().every((r) => r.handler === "yes"));
});

test("the handler lists match the real parsers (no stale entries, no missing ones)", () => {
  for (const name of PUBLIC_COMMANDS_HANDLED) {
    const p = parseMessage(`/${name}`, ctx);
    assert.ok(p.action === "answer" || p.action === "flow" || p.action === "forget" || (p.action === "help" && !p.unknown), `/${name} must be a known command`);
  }
  const p = parseMessage("/definitely_not_a_command", ctx);
  assert.deepEqual(p, { action: "help", unknown: true });
  // every command of the registry that is public/hidden is in the list, and admin ones are not
  for (const c of COMMANDS.filter((c) => c.kind === "public" || c.kind === "hidden")) assert.ok((PUBLIC_COMMANDS_HANDLED as readonly string[]).includes(c.name));
  for (const c of COMMANDS.filter((c) => c.kind === "admin" || c.kind === "admin_hidden")) assert.ok(ADMIN_COMMANDS_HANDLED.map((x) => x.slice(1)).includes(c.name));
  for (const a of ADMIN_COMMANDS_HANDLED) assert.ok(!(PUBLIC_COMMANDS_HANDLED as readonly string[]).includes(a.slice(1)));
});

test("scope separation: default scope has public commands only, the admin chat has public + admin", () => {
  const { calls } = buildPlan(ENV);
  const def = calls.find((c) => c.label === "commands (everybody)")!;
  const adm = calls.find((c) => c.label === "commands (admin chat)")!;
  const names = (c: typeof def) => (c.body.commands as { command: string }[]).map((x) => x.command);
  assert.deepEqual(names(def), ["events", "suggest", "myevents", "help"]);
  assert.deepEqual(def.body.scope, { type: "default" });
  assert.deepEqual(adm.body.scope, { type: "chat", chat_id: 42 });
  assert.deepEqual(names(adm), ["events", "suggest", "myevents", "help", "stats", "sources", "venues", "venue", "pending", "suggested", "trust", "untrust", "ban", "unban", "preview", "addevent", "cancel"]);
  assert.ok((adm.body.commands as unknown[]).length <= 100);
  for (const a of ["stats", "sources", "venues", "venue", "pending", "suggested", "trust", "untrust", "ban", "unban", "preview", "addevent", "cancel"]) assert.ok(!names(def).includes(a));
  for (const hidden of ["start", "today", "tomorrow", "weekend", "forget"]) assert.ok(!names(def).includes(hidden) && !names(adm).includes(hidden), hidden); // hidden stays hidden
  for (const d of ["describe", "redescribe", "describe_info", "priceinfo", "reprice", "addvenue"]) assert.ok(!names(def).includes(d) && !names(adm).includes(d)); // admin_hidden: in no menu
});

test("without ADMIN_TELEGRAM_ID the admin menu is skipped with a warning", () => {
  const p = buildPlan({ TELEGRAM_BOT_TOKEN: TOKEN });
  assert.ok(!p.calls.some((c) => c.label.includes("admin")));
  assert.match(p.warnings[0], /ADMIN_TELEGRAM_ID/);
});

test("refuses a command without a handler and an admin command in the public scope", () => {
  const ghost: CommandDef = { name: "ghost", description: "Нет обработчика", kind: "public" };
  assert.throws(() => buildPlan(ENV, {}, [...COMMANDS, ghost]), /\/ghost: no handler/);
  const leak: CommandDef = { name: "sources", description: "x", kind: "public" };
  assert.throws(() => buildPlan(ENV, {}, [...COMMANDS.filter((c) => c.name !== "sources"), leak]), /admin command in the public scope/);
  assert.throws(() => buildPlan(ENV, {}, [{ name: "Bad-Name", description: "x", kind: "public" }]), /invalid command name/);
  assert.throws(() => buildPlan(ENV, {}, [COMMANDS[0], COMMANDS[0]]), /listed twice/);
});

test("profile texts are the agreed Russian ones and fit Telegram limits", () => {
  assert.equal(BOT_SHORT_DESCRIPTION, "Афиша и встречи в Парме, Милане и Болонье");
  assert.match(BOT_DESCRIPTION, /^Афиша Пармы, Милана и Болоньи: события, выставки и места\./);
  assert.ok(BOT_DESCRIPTION.length <= 512 && BOT_SHORT_DESCRIPTION.length <= 120);
  const methods = buildPlan(ENV).calls.map((c) => c.method);
  assert.deepEqual(methods, ["setMyCommands", "setMyCommands", "setMyDescription", "setMyShortDescription"]);
});

test("menu button only with the flag, and only for an https URL", () => {
  assert.ok(!buildPlan({ ...ENV, APP_URL: "https://x.app" }).calls.some((c) => c.method === "setChatMenuButton"));
  const call = buildPlan({ ...ENV, APP_URL: "https://x.app" }, { menuButton: true }).calls.at(-1)!;
  assert.deepEqual(call.body, { menu_button: { type: "web_app", text: "Открыть", web_app: { url: "https://x.app" } } });
  assert.equal((buildPlan(ENV, { menuButton: true, appUrl: "https://y.app" }).calls.at(-1)!.body.menu_button as { web_app: { url: string } }).web_app.url, "https://y.app");
  assert.throws(() => buildPlan(ENV, { menuButton: true }), /https/);
  assert.throws(() => buildPlan(ENV, { menuButton: true, appUrl: "http://x.app" }), /https/);
});

test("dry run prints the calls, sends nothing, works without a token and never shows the token", async () => {
  let fetched = 0;
  const f = (async () => { fetched++; return new Response("{}"); }) as typeof fetch;
  const out = await runSetup(buildPlan(ENV), { dry: true, env: ENV, f });
  assert.equal(fetched, 0);
  assert.equal(out.code, 0);
  const text = out.lines.join("\n");
  assert.match(text, /\[dry\] setMyCommands \(commands \(everybody\)\)/);
  assert.match(text, /setMyShortDescription/);
  assert.match(text, /Афиша и встречи в Парме/);
  assert.ok(!text.includes(TOKEN) && !text.includes("SECRET-TOKEN"));
  const noToken = await runSetup(buildPlan({}), { dry: true, env: {}, f });
  assert.equal(noToken.code, 0);
});

test("missing token: clear message, exit code 1, nothing sent", async () => {
  let fetched = 0;
  const f = (async () => { fetched++; return new Response("{}"); }) as typeof fetch;
  const out = await runSetup(buildPlan(ENV), { dry: false, env: { ADMIN_TELEGRAM_ID: "42" }, f });
  assert.equal(fetched, 0);
  assert.equal(out.code, 1);
  assert.match(out.lines.join("\n"), /TELEGRAM_BOT_TOKEN is not set/);
});

test("real run: ok/failed per call in the summary, token never printed", async () => {
  const seen: string[] = [];
  const f = (async (url: string) => {
    seen.push(url.split("/").pop()!);
    const failing = url.endsWith("setMyShortDescription");
    return new Response(JSON.stringify(failing ? { ok: false, error_code: 400, description: `Bad Request ${TOKEN}` } : { ok: true, result: true }));
  }) as unknown as typeof fetch;
  const out = await runSetup(buildPlan(ENV), { dry: false, env: ENV, f });
  assert.deepEqual(seen, ["setMyCommands", "setMyCommands", "setMyDescription", "setMyShortDescription"]);
  assert.equal(out.code, 1);
  assert.deepEqual(out.results.map((r) => r.ok), [true, true, true, false]);
  const text = out.lines.join("\n");
  assert.match(text, /ok\s+commands \(everybody\)/);
  assert.match(text, /FAILED short description/);
  assert.ok(!text.includes("SECRET-TOKEN"), "token leaked into the summary");
});
