import type { Fetcher } from "../fetcher.ts";
import type { Llm } from "./llm.ts";
import type { RawItem, SourceRow, Window } from "../types.ts";

export type AdapterCtx = {
  source: SourceRow;
  window: Window;
  now: Date;
  // robots-checked GET: returns null (and notes why) if robots.txt forbids the URL
  get: (url: string, accept?: string) => Promise<{ status: number; text: string; hash: string } | null>;
  fetcher: Fetcher;
  llm: Llm | null;
  // true if this exact page content was already processed for this source (saves LLM calls)
  isUnchanged: (url: string, hash: string) => Promise<boolean>;
  notes: string[];
};
export type AdapterResult = { items: RawItem[]; pages: number };
export type Adapter = (ctx: AdapterCtx) => Promise<AdapterResult>;

export const cfg = <T>(ctx: AdapterCtx, key: string, fallback: T): T => (ctx.source.fetch_config[key] as T | undefined) ?? fallback;
export const baseUrl = (ctx: AdapterCtx) => (ctx.source.base_url ?? "").replace(/\/$/, "");
