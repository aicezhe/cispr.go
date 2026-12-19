// The card of a suggested place: exhibitions use the bot's exhibition card, everything else the schema-driven place card.
import { exhibitionBlock, type DigestEvent } from "./format.ts";
import { endOfRomeDay, parseDay } from "./time.ts";
import { isSuggestType } from "../suggest/schemas.ts";
import { placeCard } from "../suggest/card.ts";
import { parseUserPrice } from "../suggest/validate.ts";
import { isExhibitionKind } from "./placeMaterialize.ts";

const priceOf = (data: Record<string, unknown>) => (typeof data.price === "string" ? parseUserPrice(data.price) : null);

/** The card the author sees in the preview, and the admin and the "already exists" reply use: the bot's own card formats. */
export function previewHtml(data: Record<string, unknown>, now: Date, head: string | null = "<b>Проверьте предложение</b>"): string {
  if (!isSuggestType(data.type)) return "";
  if (isExhibitionKind(data)) {
    const p = priceOf(data);
    const pr = p?.ok ? p.value : null;
    const permanent = data.kind === "perm_exhibition";
    const e: DigestEvent = {
      id: "preview", title: String(data.name ?? ""), startAt: now, endAt: !permanent && typeof data.end_date === "string" ? endOfRomeDay(parseDay(data.end_date)) : null, allDay: true,
      placeName: String(data.address ?? ""), category: "exhibition", priceType: pr ? pr.type : "unknown", priceFrom: pr?.from ?? null, priceTo: pr ? (pr.type === "free" ? null : pr.to) : null,
      priceReduced: pr?.reduced ?? null, permanent, url: typeof data.link === "string" ? data.link : null, byUsers: true, description: (data.description as string) ?? (data.note as string) ?? null,
    };
    return [...(head ? [head] : []), ...exhibitionBlock(e)].join("\n");
  }
  return `${head ? head + "\n" : ""}${placeCard(data, { byUsers: true })}`;
}

