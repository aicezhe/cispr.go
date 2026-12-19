// Genre / format words: Italian and English source terms -> Russian. Used ONLY to normalise wording and to check, in code,
// that a summary does not name a genre the source never states. Nothing here is ever used to guess a genre.
export type Genre = { ru: string; src: RegExp; ruRe: RegExp };

const L = "(?<![\\p{L}\\p{N}])";
const R = "(?![\\p{L}\\p{N}])";
const src = (...w: string[]) => new RegExp(`${L}(?:${w.join("|")})${R}`, "iu");

// More specific entries first: "concerto sinfonico" is a symphonic concert AND a concert.
export const GENRES: Genre[] = [
  { ru: "оперетта", src: src("operetta"), ruRe: /оперетт\p{L}*/iu },
  { ru: "опера", src: src("opera", "opera lirica"), ruRe: new RegExp(`${L}опер(?:а|ы|е|у|ой|ою)${R}`, "iu") },
  { ru: "балет", src: src("balletto", "ballet"), ruRe: /балет\p{L}*/iu },
  { ru: "симфонический концерт", src: src("concerto sinfonico", "symphonic concert", "symphony concert"), ruRe: /симфоническ\p{L}* концерт\p{L}*/iu },
  { ru: "инструментальный концерт", src: src("concerto strumentale", "instrumental concert"), ruRe: /инструментальн\p{L}* концерт\p{L}*/iu },
  { ru: "сольный концерт", src: src("recital"), ruRe: /сольн\p{L}* концерт\p{L}*|реситал\p{L}*/iu },
  { ru: "концерт", src: src("concerto", "concert", "concerti"), ruRe: /концерт\p{L}*/iu },
  { ru: "мюзикл", src: src("musical"), ruRe: /мюзикл\p{L}*/iu },
  { ru: "спектакль", src: src("spettacolo teatrale", "spettacolo", "theatre play", "theater play"), ruRe: /спектакл\p{L}*|пьес\p{L}*/iu },
  { ru: "комедия", src: src("commedia", "comedy"), ruRe: /комеди\p{L}*/iu },
  { ru: "кабаре", src: src("cabaret"), ruRe: /кабаре/iu },
  { ru: "выставка", src: src("mostra", "esposizione", "exhibition"), ruRe: /выставк\p{L}*/iu },
  { ru: "DJ-сет", src: src("dj set", "dj-set", "djset"), ruRe: /dj[- ]?сет\p{L}*/iu },
  { ru: "фестиваль", src: src("festival"), ruRe: /фестивал\p{L}*/iu },
  { ru: "фильм", src: src("film", "proiezione"), ruRe: /фильм\p{L}*|кинопоказ\p{L}*|показ фильма/iu },
  { ru: "экскурсия", src: src("visita guidata", "guided tour"), ruRe: /экскурси\p{L}*/iu },
  { ru: "лекция", src: src("conferenza", "lezione", "lecture"), ruRe: /лекци\p{L}*/iu },
  { ru: "мастер-класс", src: src("laboratorio", "workshop"), ruRe: /мастер-класс\p{L}*|мастерск\p{L}*/iu },
];

// What the source says about HOW it is performed. A Russian clarification may appear in a summary only with its source phrase.
export type Clarification = { ru: RegExp; src: RegExp };
export const CLARIFICATIONS: Clarification[] = [
  { ru: /инструментальн\p{L}*/iu, src: src("strumental\\p{L}*", "solo strumentale", "instrumental") },
  { ru: /вокальн\p{L}*/iu, src: src("vocal\\p{L}*", "cantat\\p{L}*") },
  { ru: /без слов/iu, src: src("senza parole") },
  { ru: /на итальянском/iu, src: src("in lingua italiana", "in italiano", "in italian") },
  { ru: /оркестр\p{L}*/iu, src: src("orchestra", "orchestr\\p{L}*") },
  { ru: /(?:с|и) хор\p{L}*|хор\p{L}*/iu, src: src("coro", "cori", "choir") },
  { ru: /титр\p{L}*|субтитр\p{L}*/iu, src: src("sopratitol\\p{L}*", "sottotitol\\p{L}*", "surtitle\\p{L}*", "subtitle\\p{L}*") },
];

export const genresInSource = (text: string): Set<string> => new Set(GENRES.filter((g) => g.src.test(text)).map((g) => g.ru));
export const genresInRussian = (text: string): Set<string> => new Set(GENRES.filter((g) => g.ruRe.test(text)).map((g) => g.ru));

/** Normalises a source genre term to its Russian wording ("balletto" -> "балет"), or null if the term is not in the table. */
export function normalizeGenre(term: string): string | null {
  const hit = GENRES.find((g) => g.src.test(term.trim()));
  return hit ? hit.ru : null;
}
