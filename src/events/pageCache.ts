// One fetch per URL per run, shared by the description step and the price step. Goes through the existing fetcher
// (robots.txt, user agent, 1 request a second per host). The cleaned text, its hash and the page's own rubric are also kept in
// page_cache, so the hash of a page is known later (a changed hash is what triggers a new attempt).
import type { Db } from "./db.ts";
import { sha256, type Fetcher } from "./fetcher.ts";
import { mainText, pageCategory } from "./describe.ts";

export type Page = { ok: true; url: string; text: string; hash: string; category: string | null } | { ok: false; url: string; reason: string };
export type PageCache = { get(url: string): Promise<Page>; fetches(): number };

export function createPageCache(db: Db | null, fetcher: Fetcher): PageCache {
  const memo = new Map<string, Promise<Page>>();
  let fetched = 0;
  async function load(url: string): Promise<Page> {
    const ok = await fetcher.allowed(url);
    if (ok !== true) return { ok: false, url, reason: ok === false ? "robots.txt disallows the page" : "robots.txt unreadable" };
    let html: string;
    try {
      fetched++;
      const r = await fetcher.get(url, "text/html");
      if (r.status !== 200) return { ok: false, url, reason: `page returned HTTP ${r.status}` };
      html = r.text;
    } catch (e) {
      return { ok: false, url, reason: `fetch failed: ${(e as Error).message}` };
    }
    const text = mainText(html);
    if (text.length < 80) return { ok: false, url, reason: "page text is too short" };
    const page: Page = { ok: true, url, text, hash: sha256(text), category: pageCategory(html) };
    if (db) {
      await db.query(
        `INSERT INTO page_cache (url, content_hash, text, category, fetched_at) VALUES ($1,$2,$3,$4, now())
         ON CONFLICT (url) DO UPDATE SET content_hash = EXCLUDED.content_hash, text = EXCLUDED.text, category = EXCLUDED.category, fetched_at = now()`,
        [url, page.hash, text, page.category],
      ).catch(() => {}); // the cache is an optimisation: a failing write never breaks a run
    }
    return page;
  }
  return {
    get(url) {
      let p = memo.get(url);
      if (!p) { p = load(url); memo.set(url, p); }
      return p;
    },
    fetches: () => fetched,
  };
}
