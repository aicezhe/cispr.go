/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { handleUpdate } from "./admin.ts";
import { COMMANDS } from "../bot/commands.ts";
import { KIND_DETAILS, addressKey, nameKey, parseAddVenue, seedClubs, validateClubFile, type ClubFile } from "./clubs.ts";
import { clubCard, MEMBERS_ONLY_LABEL, OUTSIDE_CITY_LABEL } from "./format.ts";
import { activityForVenueType } from "./typeMap.ts";
import { makeDb, TEST_URL } from "./testdb.ts";

const skip = TEST_URL ? false : "TEST_DATABASE_URL is not set";
const file = (city: string): ClubFile => JSON.parse(readFileSync(new URL(`../../data/clubs_${city}.json`, import.meta.url), "utf8"));
const parma = file("parma");

// ---- pure ----------------------------------------------------------------------------------------
test("clubs_parma.json is valid: 21 venues, 13 with an address, 8 without; flags as in the brief", () => {
  assert.deepEqual(validateClubFile(parma), []);
  assert.equal(parma.venues.length, 21);
  assert.equal(parma.venues.filter((v) => v.address).length, 13);
  assert.equal(parma.venues.filter((v) => v.address === null).length, 8);
  const by = (n: string) => parma.venues.find((v) => v.name === n)!;
  assert.equal(by("Fuori Orario").members_only && by("Fuori Orario").outside_city, true);
  assert.equal(by("Bebop").outside_city, true);
  assert.equal(by("Bebop").members_only, false);
  assert.deepEqual(parma.venues.filter((v) => v.members_only).map((v) => v.name).sort(), ["ARCI Pulp", "Circolo Arci Amici Colombofili", "Fuori Orario", "Powstar Cinema Club"]);
  assert.equal(by("Sound Cafe'").website, "https://soundcafeparma.it");
  assert.equal(by("Powstar Cinema Club").aliases![0], "ARCI PWCC");
  assert.ok(parma.venues.every((v) => !("status" in v)));
});
test("validation: bad kind, bad link, HTML, duplicate, non-boolean flag", () => {
  const ok = { name: "A", address: null, website: null, kind_detail: "disco", members_only: false, outside_city: false } as const;
  const bad = (o: any) => validateClubFile({ city: "parma", venues: [{ ...ok, ...o }] });
  assert.deepEqual(bad({}), []); // a null address and a null website are fine
  assert.match(bad({ kind_detail: "bar" })[0], /kind_detail/);
  assert.match(bad({ website: "ftp://x" })[0], /website/);
  assert.match(bad({ name: "<b>x</b>" })[0], /name/);
  assert.match(bad({ members_only: "yes" })[0], /members_only/);
  assert.match(bad({ address: "" })[0], /address/);
  assert.match(validateClubFile({ city: "parma", venues: [ok, { ...ok, name: "a" }] })[0], /duplicate/);
  assert.deepEqual(validateClubFile({ city: "parma", venues: [ok, { ...ok, name: "A", address: "Via Roma 1" }, { ...ok, name: "A", address: "Via Dante 2" }] }).length, 1 /* the first two share a null address */);
});
test("keys: names ignore case, accents, punctuation and filler words; addresses ignore postcode, city and the street type", () => {
  assert.equal(nameKey("El Dorado Disco Club"), nameKey("el dorado"));
  assert.equal(nameKey("Sound Cafe'"), nameKey("SOUND CAFÈ"));
  assert.notEqual(nameKey("Discoteca SottoSopra"), nameKey("El Dorado"));
  assert.equal(addressKey("Via Renzo del Chicca 4/B, Parma"), addressKey("via renzo del chicca 4, 43100 Parma"));
  assert.notEqual(addressKey("Via Roma 89, 43100 Parma"), addressKey("Via Roma 91, Parma"));
  assert.equal(addressKey(null), null);
});
test("club card: labels for Arci members and outside the city; nothing else is claimed", () => {
  assert.equal(MEMBERS_ONLY_LABEL, "только для членов AICS/Arci");
  assert.equal(OUTSIDE_CITY_LABEL, "за городом");
  const c = clubCard({ name: "Fuori Orario", address: "Via Don Minzoni 96/B", website: "https://fuoriorariotaneto.com", kind_label: "живая музыка", members_only: true, outside_city: true });
  assert.match(c, /^🪩 <b>Fuori Orario<\/b>/);
  assert.match(c, /живая музыка · только для членов AICS\/Arci · за городом/);
  const plain = clubCard({ name: "Club 500", address: null, kind_label: "дискотека" });
  assert.doesNotMatch(plain, /Arci|за городом|📍/);
});
test("typeMap: venue type club is the app's «Клуб» activity", () => {
  assert.equal(activityForVenueType("club"), "club");
  assert.equal(activityForVenueType("museum"), null);
});
test("/addvenue parsing", () => {
  const p = parseAddVenue("/addvenue Bebop | Piazza Miodini 10, Felino (PR) | - | disco | outside");
  assert.deepEqual(p.ok && p.club, { name: "Bebop", address: "Piazza Miodini 10, Felino (PR)", website: null, kind_detail: "disco", members_only: false, outside_city: true });
  const q = parseAddVenue("/addvenue Pulp | - | - | arci | members | milano");
  assert.equal(q.ok && q.city, "milano");
  assert.equal(q.ok && q.club.members_only, true);
  assert.equal(parseAddVenue("/addvenue only name").ok, false);
  assert.equal(parseAddVenue("/addvenue X | - | - | pub").ok, false);
});

// ---- database ------------------------------------------------------------------------------------
let h: Awaited<ReturnType<typeof makeDb>>;
before(async () => { if (!skip) h = await makeDb(); });
after(async () => { if (h) await h.drop(); });
const clubs = async (city = "parma") => (await h.db.query("SELECT * FROM venues WHERE city = $1 AND type = 'club' ORDER BY name", [city])).rows;

test("seed: creates every row as type club with the flags; null addresses stay null; a second run changes nothing", { skip }, async () => {
  await h.db.query("DELETE FROM venues");
  const a = await seedClubs(h.db, parma);
  assert.deepEqual([a.total, a.created, a.updated, a.unchanged], [21, 21, 0, 0]);
  const rows = await clubs();
  assert.equal(rows.length, 21);
  const by = (n: string) => rows.find((r) => r.name === n);
  assert.equal(by("Ratafià").address, null);
  assert.equal(by("Fuori Orario").outside_city, true);
  assert.equal(by("ARCI Pulp").members_only, true);
  assert.equal(by("ARCI Pulp").kind_detail, "arci");
  assert.equal(by("Club 500").members_only, false);
  const before = JSON.stringify(rows);
  const b = await seedClubs(h.db, parma);
  assert.deepEqual([b.created, b.updated, b.unchanged], [0, 0, 21]);
  assert.equal(JSON.stringify(await clubs()), before);
});

test("merge: an existing row is matched by name, alias or address; values are filled, never duplicated or erased", { skip }, async () => {
  await h.db.query("DELETE FROM venues");
  const ins = (name: string, address: string | null, extra = "") => h.db.query(`INSERT INTO venues (city, name, type, address, website, notes) VALUES ('parma',$1,'club',$2,$3,$4)`, [name, address, extra ? "https://old.example" : null, extra || null]);
  await ins("ARCI PWCC", null, "kept note");                        // alias of Powstar
  await ins("El Dorado", null);                                      // same name without the filler words; the file adds an address
  await ins("Fuori Orario", "Via Don Minzoni 96/B Taneto");          // same address key
  await ins("Campus Industry", "Largo Simonini");                    // already complete
  await ins("Bebop", "Via Roma 1, Felino");                          // same name, other address -> a different venue
  const r = await seedClubs(h.db, parma);
  assert.deepEqual([r.total, r.created, r.updated, r.unchanged], [21, 16, 4, 0]);
  assert.deepEqual(r.conflicts, [{ file: "Bebop", existing: "Bebop" }]); // same name, other address: reported, never overwritten
  assert.deepEqual(r.merged.map((m) => m.existing).sort(), ["ARCI PWCC", "Campus Industry", "El Dorado", "Fuori Orario"]);
  const rows = await clubs();
  assert.equal(rows.length, 21);
  assert.equal(rows.find((x) => x.name === "Bebop").address, "Via Roma 1, Felino");
  const pw = rows.find((x) => x.name === "Powstar Cinema Club");
  assert.deepEqual([pw.address, pw.members_only, pw.aliases, pw.notes], ["Strada Vallazza 36, Parma", true, ["ARCI PWCC"], "kept note"]);
  assert.equal(pw.website, "https://old.example", "a null website in the file never erases the row's own");
  assert.equal(rows.find((x) => x.name === "El Dorado Disco Club").address, "Via Marco Emilio Lepido 227, Parma");
  assert.equal(rows.some((x) => x.name === "El Dorado"), false);
  const fo = rows.find((x) => x.name === "Fuori Orario");
  assert.deepEqual([fo.members_only, fo.outside_city, fo.website, fo.kind_detail], [true, true, "https://fuoriorariotaneto.com", "live"]);
  // idempotent after a merge
  const again = await seedClubs(h.db, parma);
  assert.deepEqual([again.created, again.updated, again.unchanged, again.conflicts.length], [0, 0, 20, 1]);
  assert.equal((await clubs()).length, 21);
});

const ENV = { TELEGRAM_BOT_TOKEN: "1:a", ADMIN_TELEGRAM_ID: "777", TELEGRAM_API_BASE: "http://tg.local" };
function tg() {
  const sent: string[] = [];
  const f = (async (_u: string, init: any) => { const b = JSON.parse(init.body); if (b.text) sent.push(b.text); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }); }) as unknown as typeof fetch;
  return { sent, f };
}
const msg = (text: string, id = 777): any => ({ message: { chat: { id, type: "private" }, from: { id }, text } });

test("/venues clubs parma lists the cards; plain /venues does not mix clubs in; /addvenue adds and merges; admin only", { skip }, async () => {
  await h.db.query("DELETE FROM venues");
  await seedClubs(h.db, parma);
  const t = tg();
  await handleUpdate(msg("/venues clubs parma"), { db: h.db, env: ENV, f: t.f });
  const all = t.sent.join("\n");
  assert.match(all, /Клубы · parma: 21/);
  assert.match(all, /🪩 <b>Fuori Orario<\/b>/);
  assert.match(all, /только для членов AICS\/Arci/);
  assert.match(all, /за городом/);
  assert.match(all, /Ratafià/);
  const t2 = tg();
  await handleUpdate(msg("/venues parma"), { db: h.db, env: ENV, f: t2.f });
  assert.doesNotMatch(t2.sent.join(""), /Fuori Orario/);
  const t3 = tg();
  await handleUpdate(msg("/addvenue Nuovo Club | Via Roma 1, Parma | https://nuovo.example | disco | outside"), { db: h.db, env: ENV, f: t3.f });
  assert.match(t3.sent[0], /Добавлено: Nuovo Club/);
  await handleUpdate(msg("/addvenue nuovo club | Via Roma 1, 43100 Parma | - | disco | outside"), { db: h.db, env: ENV, f: t3.f });
  assert.match(t3.sent[1], /Уже есть|Обновлено/);
  assert.equal((await clubs()).filter((x) => x.name.toLowerCase() === "nuovo club").length, 1);
  const t4 = tg();
  await handleUpdate(msg("/addvenue Hack | - | - | disco", 5), { db: h.db, env: ENV, f: t4.f });
  assert.equal((await clubs()).some((x) => x.name === "Hack"), false);
  const t5 = tg();
  await handleUpdate(msg("/venue fuori orario"), { db: h.db, env: ENV, f: t5.f });
  assert.match(t5.sent[0], /🪩 <b>Fuori Orario<\/b>/);
});

test("/addvenue is registered as a hidden admin command", () => {
  const c = COMMANDS.find((x) => x.name === "addvenue");
  assert.equal(c?.kind, "admin_hidden");
});

// ---- Milano --------------------------------------------------------------------------------------
const milano = file("milano");
test("clubs_milano.json is valid: 19 venues, 15 with an address, 4 without; flags as in the brief", () => {
  assert.deepEqual(validateClubFile(milano), []);
  assert.equal(milano.city, "milano");
  assert.equal(milano.venues.length, 19);
  assert.deepEqual(milano.venues.filter((v) => v.address === null).map((v) => v.name).sort(), ["Apollo", "Hollywood", "Santeria Toscana 31", "Super Club"]);
  assert.deepEqual(milano.venues.filter((v) => v.members_only).map((v) => v.name).sort(), ["Arci Bellezza", "Circolo Magnolia", "La Scighera"]);
  assert.deepEqual(milano.venues.filter((v) => v.outside_city).map((v) => v.name), ["Circolo Magnolia"]);
  const kinds = Object.fromEntries(milano.venues.map((v) => [v.name, v.kind_detail]));
  assert.deepEqual([kinds["Amnesia Milano"], kinds["Tempio del Futuro Perduto"], kinds["Bobino Milano"], kinds["Blue Note Milano"], kinds["Fabrique"]], ["techno", "cultural_center", "dinner_club", "jazz", "live"]);
  assert.equal(milano.venues.find((v) => v.name === "VOLT")!.website, "https://voltclub.it");
  assert.equal(milano.venues.find((v) => v.name === "The Club Milano")!.website, "https://theclubmilano.com");
});

test("milano seed: 19 rows in city milano, Parma untouched, merge with an existing row, idempotent; /venues clubs milano", { skip }, async () => {
  await h.db.query("DELETE FROM venues");
  await seedClubs(h.db, parma);
  await h.db.query("INSERT INTO venues (city, name, type, address) VALUES ('milano', 'Volt', 'club', NULL), ('milano', 'Plastic', 'club', 'Viale Umbria 120')");
  const r = await seedClubs(h.db, milano);
  assert.deepEqual([r.total, r.created, r.updated, r.unchanged, r.conflicts.length], [19, 17, 2, 0, 0]);
  assert.deepEqual(r.merged.map((m) => m.existing).sort(), ["Plastic", "Volt"]);
  const rows = await clubs("milano");
  assert.equal(rows.length, 19);
  assert.equal(rows.find((x) => x.name === "VOLT").website, "https://voltclub.it");
  assert.equal(rows.find((x) => x.name === "Circolo Magnolia").outside_city, true);
  assert.equal(rows.find((x) => x.name === "Super Club").address, null);
  assert.equal((await clubs("parma")).length, 21);
  const again = await seedClubs(h.db, milano);
  assert.deepEqual([again.created, again.updated, again.unchanged], [0, 0, 19]);
  const t = tg();
  await handleUpdate(msg("/venues clubs milano"), { db: h.db, env: ENV, f: t.f });
  const all = t.sent.join("\n");
  assert.match(all, /Клубы · milano: 19/);
  assert.match(all, /Circolo Magnolia[\s\S]*только для членов AICS\/Arci · за городом/);
  assert.doesNotMatch(all, /Fuori Orario/);
});

// ---- Bologna -------------------------------------------------------------------------------------
const bologna = file("bologna");
test("clubs_bologna.json is valid: 19 venues, all with an address; flags and kinds as in the brief", () => {
  assert.deepEqual(validateClubFile(bologna), []);
  assert.equal(bologna.city, "bologna");
  assert.equal(bologna.venues.length, 19);
  assert.ok(bologna.venues.every((v) => v.address));
  assert.deepEqual(bologna.venues.filter((v) => v.members_only).map((v) => v.name).sort(), ["Freakout Club", "Link", "Locomotiv Club", "Studio 54"]);
  assert.equal(bologna.venues.some((v) => v.outside_city), false);
  const by = (n: string) => bologna.venues.find((v) => v.name === n)!;
  assert.deepEqual([by("Link").kind_detail, by("Matis Club").kind_detail, by("Ex Centrale").kind_detail, by("Cassero LGBTI+ Center").kind_detail, by("Estragon").kind_detail], ["techno", "dinner_club", "cultural_center", "arci", "live"]);
  assert.deepEqual([by("Kindergarten").website, by("Locomotiv Club").website, by("Estragon").website], ["https://derkindergarten.it", "https://locomotivclub.it", "https://www.estragon.it"]);
  assert.deepEqual(by("Clique Club").aliases, ["Giostrà"]);
  assert.ok(bologna.venues.every((v) => (KIND_DETAILS as readonly string[]).includes(v.kind_detail)));
});

test("bologna seed: merge by alias and by name+address, a same-name-other-address row is reported, other cities untouched, idempotent; /venues clubs bologna; totals per city", { skip }, async () => {
  await h.db.query("DELETE FROM venues");
  await seedClubs(h.db, parma);
  await seedClubs(h.db, milano);
  await h.db.query("INSERT INTO venues (city, name, type, address, website) VALUES ('bologna', 'Giostrà', 'club', NULL, NULL), ('bologna', 'Estragon', 'club', 'Via Stalingrado 83, 40128 Bologna', 'https://old.example'), ('bologna', 'Link', 'club', 'Via Roma 1, Bologna', NULL)");
  const r = await seedClubs(h.db, bologna);
  assert.deepEqual([r.total, r.created, r.updated, r.unchanged], [19, 16, 2, 0]);
  assert.deepEqual(r.merged.map((m) => m.existing).sort(), ["Estragon", "Giostrà"]);
  assert.deepEqual(r.conflicts, [{ file: "Link", existing: "Link" }]); // same name at another address: reported, not overwritten
  const rows = await clubs("bologna");
  assert.equal(rows.length, 19);
  const cl = rows.find((x) => x.name === "Clique Club");
  assert.deepEqual([cl.aliases, cl.address], [["Giostrà"], "Via Enrico Mattei 46/L, Bologna"]);
  assert.equal(rows.some((x) => x.name === "Giostrà"), false);
  assert.equal(rows.find((x) => x.name === "Estragon").website, "https://www.estragon.it");
  assert.equal(rows.find((x) => x.name === "Link").address, "Via Roma 1, Bologna");
  const again = await seedClubs(h.db, bologna);
  assert.deepEqual([again.created, again.updated, again.unchanged, again.conflicts.length], [0, 0, 18, 1]);
  const t = tg();
  await handleUpdate(msg("/venues clubs bologna"), { db: h.db, env: ENV, f: t.f });
  const all = t.sent.join("\n");
  assert.match(all, /Клубы · bologna: 19/);
  assert.match(all, /Locomotiv Club[\s\S]*только для членов AICS\/Arci/);
  assert.doesNotMatch(all, /за городом|Fuori Orario|Plastic/);
  const per = (await h.db.query("SELECT city, count(*)::int n FROM venues WHERE type = 'club' GROUP BY city ORDER BY city")).rows;
  assert.deepEqual(per.map((x) => [x.city, x.n]), [["bologna", 19], ["milano", 19], ["parma", 21]]);
});
