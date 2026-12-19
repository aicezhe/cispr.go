// The ONE place that says what /suggest asks for. Adding a type or a field is a change to this data, not a new handler:
// the flow (src/suggest/engine.ts), the validation, the preview card and the venue/exhibition created on approval all read it.
import { SUBMIT_TYPES, type ActivityId } from "../events/typeMap.ts";
import { GROUPS, KIND_LABELS } from "../places/groups.ts";

export type SuggestType = Exclude<ActivityId, "club">;
export type Opt = { v: string; l: string };
export type FieldKind = "text" | "enum" | "multi" | "bool" | "date" | "price" | "link";
export type Field = {
  id: string;
  label: string;            // short name (preview card, «Изменить поле»)
  ask: string;              // the question
  kind: FieldKind;
  required: boolean;        // optional fields get [Пропустить]
  min?: number; max?: number; // text length (characters)
  options?: Opt[];          // enum / multi
  optionsBy?: { field: string; map: Record<string, Opt[]> }; // options that depend on an earlier answer (the kinds of the chosen group)
  when?: { field: string; in: string[] }; // asked only when another answer is one of these
  nudge?: boolean;          // link: when skipped, ask once more
  card?: "line" | "hidden"; // how the preview card shows it (default: a «Label: value» line)
};
export type TypeSchema = {
  type: SuggestType;
  fields: Field[];                          // type-specific, in the order they are asked (between the common head and the common tail)
  defaults?: Record<string, unknown>;       // answers that are never asked (a walk is free)
  kindField?: string;                       // the enum that says what the place is
  exhibitionKinds?: string[];               // kind values that are exhibitions (an event card), everything else is a venue
  venueTypeByKind?: Record<string, "museum" | "theatre">; // venues.type for a place of this kind (default: permanent_place)
  venueType?: string;                       // venues.type for every place of this type (cafe -> 'cafe', cinema -> 'cinema', walk -> 'walk', board_games -> 'boardgames')
};

/** The field with its options worked out from the answers so far (an enum whose options depend on another answer). */
export const resolveField = (f: Field, data: Record<string, unknown>): Field =>
  f.optionsBy ? { ...f, options: f.optionsBy.map[String(data[f.optionsBy.field])] ?? [] } : f;

const opts = (...pairs: [string, string][]): Opt[] => pairs.map(([v, l]) => ({ v, l }));

// Common to every type: name and address/area first, an optional note last.
export const COMMON_HEAD: Field[] = [
  { id: "name", label: "Название", ask: "Название? (2–80 символов)", kind: "text", required: true, min: 2, max: 80 },
  { id: "address", label: "Адрес или район", ask: "Адрес или район? (например «Via Garibaldi 12» или «Oltretorrente»)", kind: "text", required: true, min: 3, max: 120 },
];
export const COMMON_TAIL: Field[] = [
  { id: "note", label: "Заметка", ask: "Заметка? (до 300 символов; без @упоминаний)", kind: "text", required: false, min: 1, max: 300 },
];
const LINK: Field = { id: "link", label: "Ссылка", ask: "Ссылка? Только https://…, без сокращателей (bit.ly и т.п.). Ссылку мы не открываем.", kind: "link", required: false };
const PRICE = (ask: string): Field => ({ id: "price", label: "Цена", ask, kind: "price", required: false });

export const SCHEMAS: Record<SuggestType, TypeSchema> = {
  cafe: {
    type: "cafe",
    kindField: "kind",
    venueType: "cafe",
    fields: [
      // group first (src/places/groups.ts), then the kind inside it: an approved place lands in that group by its kind
      { id: "group", label: "Раздел", ask: "Что это за место?", kind: "enum", required: true, card: "hidden", options: GROUPS.cafe!.map((g) => ({ v: g.key, l: `${g.emoji} ${g.label}` })) },
      { id: "kind", label: "Тип", ask: "Какой именно?", kind: "enum", required: true,
        optionsBy: { field: "group", map: Object.fromEntries(GROUPS.cafe!.map((g) => [g.key, g.kindDetails.map((k) => ({ v: k, l: KIND_LABELS[k] }))])) } },
      { id: "format", label: "Формат", ask: "Что там можно? Отметьте и нажмите «Готово».", kind: "multi", required: true, options: opts(["coffee", "кофе"], ["breakfast", "завтраки"], ["lunch", "обед"], ["dinner", "ужин"], ["aperitivo", "аперитив"], ["dessert", "десерты"]) },
      { id: "tier", label: "Цены", ask: "Ценовой уровень?", kind: "enum", required: true, options: opts(["1", "€"], ["2", "€€"], ["3", "€€€"]) },
      LINK,
    ],
  },
  theater: {
    type: "theater",
    kindField: "kind",
    exhibitionKinds: ["temp_exhibition", "perm_exhibition"],
    venueTypeByKind: { museum: "museum", theater: "theatre" },
    fields: [
      { id: "kind", label: "Что это", ask: "Что это?", kind: "enum", required: true, options: opts(["museum", "музей"], ["theater", "театр"], ["temp_exhibition", "временная выставка"], ["perm_exhibition", "постоянная экспозиция"]) },
      PRICE("Цена? Например «12 €, льготный 8 €» или «бесплатно»."),
      { ...LINK, nudge: true, ask: "Ссылка? Очень желательна: по ней мы проверяем место. Только https://…, без сокращателей." },
      { id: "end_date", label: "Закончится", ask: "Когда выставка заканчивается?", kind: "date", required: true, when: { field: "kind", in: ["temp_exhibition"] } },
      { id: "description", label: "Описание", ask: "Коротко о выставке? (до 300 символов)", kind: "text", required: false, min: 1, max: 300, when: { field: "kind", in: ["temp_exhibition"] }, card: "hidden" },
    ],
  },
  walk: {
    type: "walk",
    kindField: "kind",
    venueType: "walk",
    defaults: { price: "бесплатно" },
    fields: [
      { id: "kind", label: "Что это", ask: "Что это за прогулка?", kind: "enum", required: true, options: opts(["park", "парк"], ["embankment", "набережная"], ["center", "центр"], ["outskirts", "за городом"]) },
      { id: "start", label: "Точка старта", ask: "Откуда начинается? (2–80 символов)", kind: "text", required: true, min: 2, max: 80 },
      { id: "duration", label: "Длительность", ask: "Сколько по времени?", kind: "enum", required: true, options: opts(["30", "до 30 мин"], ["60", "1 ч"], ["120", "2 ч+"]) },
      { ...LINK, label: "Ссылка на карту", ask: "Ссылка на карту? Только https://… (необязательно)." },
    ],
  },
  cinema: {
    type: "cinema",
    kindField: "kind",
    venueType: "cinema",
    fields: [
      { id: "kind", label: "Что это", ask: "Что это?", kind: "enum", required: true, options: opts(["cinema", "кинотеатр"], ["open_air", "open air"]) },
      { id: "format", label: "Формат", ask: "Формат показов?", kind: "enum", required: true, options: opts(["regular", "обычное"], ["original", "оригинальный язык"], ["arthouse", "arthouse"], ["open_air", "open air"]) },
      // optional: a cinema of the bot's list (the name is checked against the city's cinemas when the suggestion is sent)
      { id: "cinema", label: "Кинотеатр", ask: "Показ в кинотеатре из списка бота? Напишите его название (необязательно).", kind: "text", required: false, min: 2, max: 80 },
      PRICE("Цена билета? Например «8 €» или «бесплатно»."),
      LINK,
    ],
  },
  board_games: {
    type: "board_games",
    kindField: "kind",
    venueType: "boardgames",
    fields: [
      { id: "kind", label: "Что это", ask: "Что это?", kind: "enum", required: true, options: opts(["bar", "бар"], ["club", "клуб"], ["shop", "магазин"]) },
      PRICE("Цена или плата за вход? Например «бесплатно» или «5 €»."),
      { id: "library", label: "Свои игры", ask: "Есть своя коллекция игр?", kind: "bool", required: true },
      LINK,
    ],
  },
  sport: {
    type: "sport",
    kindField: "sport",
    venueType: "sport",
    fields: [
      { id: "sport", label: "Спорт", ask: "Какой спорт?", kind: "enum", required: true, options: opts(["run", "бег"], ["gym", "зал"], ["pool", "бассейн"], ["climbing", "скалодром"], ["tennis", "теннис"], ["football", "футбол"], ["other", "другое"]) },
      { id: "setting", label: "Где", ask: "Где занимаются?", kind: "enum", required: true, options: opts(["indoor", "в помещении"], ["outdoor", "на улице"]) },
      { id: "booking", label: "Абонемент или запись", ask: "Нужен абонемент или запись заранее?", kind: "bool", required: true },
      PRICE("Цена? Например «10 €» или «бесплатно»."),
      LINK,
    ],
  },
};

/** The types /suggest offers: the app's own list (same labels as the main menu), without the ones that have no place form. */
export const SUGGEST_TYPES = SUBMIT_TYPES.filter((t): t is (typeof SUBMIT_TYPES)[number] & { id: SuggestType } => t.id in SCHEMAS);
export const isSuggestType = (v: unknown): v is SuggestType => typeof v === "string" && v in SCHEMAS;
