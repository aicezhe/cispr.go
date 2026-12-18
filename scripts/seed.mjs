// Starter catalogue of places. PLACEHOLDER DATA: replace the lists below with the real ones.
// Idempotent: rows are keyed by (source, source_id) = ('seed', slug) and skipped if they exist.
// It only touches the activity_* tables (no users, no meetups).
//   npm run db:seed
import { createPool } from "../src/lib/db.ts";

const IN_DAYS = (n, hour) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

// table, columns (beyond name/source/source_id), rows: [slug, name, extra values...]
const SEED = [
  { table: "activity_theater", cols: ["address", "venue_type"], rows: [
    ["pilotta", "Комплекс Пилотта", "Piazza della Pilotta 15, Parma", "museum"],
    ["teatro-regio", "Teatro Regio di Parma", "Strada Garibaldi 16/A, Parma", "theatre"],
    ["battistero", "Баптистерий и собор", "Piazza Duomo, Parma", "museum"],
  ] },
  { table: "activity_walk", cols: ["address", "route_length_km"], rows: [
    ["parco-ducale", "Парко Дукале", "Piazza della Pace, Parma", 3],
    ["lungoparma", "Набережная реки Парма", "Ponte Cavallotti, Parma", 4],
  ] },
  { table: "activity_cinema", cols: ["film_title", "language", "starts_at"], rows: [
    ["film-1", "Кинотеатр в центре", "Пример фильма", "it", IN_DAYS(2, 20)],
    ["film-2", "Кинотеатр в центре", "Пример фильма в оригинале", "en", IN_DAYS(4, 19)],
  ] },
  { table: "activity_cafe", cols: ["address", "price_level"], rows: [
    ["farini", "Кафе на Strada Farini", "Strada Farini, Parma", 2],
    ["campus", "Кофейня у кампуса", "Parco Area delle Scienze, Parma", 1],
    ["brigida", "Бар на Borgo Santa Brigida", "Borgo Santa Brigida, Parma", 2],
  ] },
  { table: "activity_sport", cols: ["sport_kind", "level"], rows: [
    ["run-ducale", "Пробежка в Парко Дукале", "running", "beginner"],
    ["tennis", "Теннис для всех", "tennis", null],
  ] },
  { table: "activity_board_games", cols: ["address", "is_bring_your_own"], rows: [
    ["club", "Игровой клуб", "Parma", false],
    ["campus-room", "Общая комната в кампусе", "Campus, Parma", true],
  ] },
  { table: "activity_club", cols: ["music_style", "age_limit"], rows: [
    ["club-1", "Клуб в центре", "various", 18],
    ["club-2", "Бар с живой музыкой", "live", 18],
  ] },
];

const pool = createPool();
let added = 0;
try {
  for (const { table, cols, rows } of SEED) {
    for (const [slug, name, ...values] of rows) {
      const columns = ["name", "source", "source_id", ...cols];
      const params = [name, "seed", slug, ...values];
      const marks = params.map((_, i) => `$${i + 1}`).join(", ");
      const r = await pool.query(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${marks}) ON CONFLICT (source, source_id) DO NOTHING`,
        params,
      );
      added += r.rowCount ?? 0;
    }
  }
  console.log(`seed done: ${added} new places`);
} catch (e) {
  console.error("seed error:", e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
