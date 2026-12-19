import { timingSafeEqual } from "node:crypto";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// Read-only overview of event sources. Open as /admin/sources?key=<ADMIN_SECRET>. Without a matching key the page does not exist.
export default async function SourcesAdmin({ searchParams }: { searchParams: Promise<{ key?: string }> }) {
  const secret = process.env.ADMIN_SECRET ?? "";
  const { key } = await searchParams;
  if (!secret || !key || !same(key, secret)) notFound();

  const { rows } = await getDb().query(
    `SELECT city, name, status, enabled, terms_checked_at, robots_ok, trust_rank, last_run_at, last_run_status, last_error, events_30d, notes
     FROM event_sources ORDER BY city, trust_rank, name`,
  );
  const venues = (
    await getDb().query(
      `SELECT v.city, v.name, v.website, v.outside_city, v.verified_at, v.parent_venue_id IS NOT NULL AS child, s.status, s.enabled, s.last_run_at, s.last_run_status,
              (SELECT count(*)::int FROM events e WHERE e.venue_id = v.id AND e.category = 'exhibition' AND e.status = 'ok' AND e.start_at <= now() AND COALESCE(e.end_at, e.start_at) >= now()) AS active_n
       FROM venues v LEFT JOIN event_sources s ON s.id = v.source_id ORDER BY v.city, child, v.name`,
    )
  ).rows;
  return (
    <main className="p-4 text-[12px]" style={{ overflowX: "auto" }}>
      <h1 className="mb-3 text-lg font-semibold">Источники событий</h1>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left">
            {["Город", "Источник", "Статус", "Вкл", "Условия", "robots", "Ранг", "Последний запуск", "30 дн", "Ошибка / заметка"].map((h) => (
              <th key={h} className="border-b p-1">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.city + s.name} className="align-top">
              <td className="border-b p-1">{s.city}</td>
              <td className="border-b p-1">{s.name}</td>
              <td className="border-b p-1">{s.status}</td>
              <td className="border-b p-1">{s.enabled ? "да" : "нет"}</td>
              <td className="border-b p-1">{s.terms_checked_at ? new Date(s.terms_checked_at).toISOString().slice(0, 10) : "—"}</td>
              <td className="border-b p-1">{s.robots_ok === null ? "?" : s.robots_ok ? "ok" : "нет"}</td>
              <td className="border-b p-1">{s.trust_rank}</td>
              <td className="border-b p-1">{s.last_run_at ? `${new Date(s.last_run_at).toISOString().slice(0, 16)} ${s.last_run_status ?? ""}` : "—"}</td>
              <td className="border-b p-1">{s.events_30d}</td>
              <td className="border-b p-1">{s.last_error ?? s.notes ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="mb-2 mt-8 text-lg font-semibold">Площадки</h2>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left">
            {["Город", "Площадка", "Сайт", "Проверен", "Источник", "Последний запуск", "Выставок сейчас"].map((h) => (
              <th key={h} className="border-b p-1">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {venues.map((v) => (
            <tr key={v.city + v.name} className="align-top">
              <td className="border-b p-1">{v.city}</td>
              <td className="border-b p-1">{v.child ? "↳ " : ""}{v.name}{v.outside_city ? " (за городом)" : ""}</td>
              <td className="border-b p-1">{v.website ?? "—"}</td>
              <td className="border-b p-1">{v.verified_at ? new Date(v.verified_at).toISOString().slice(0, 10) : "—"}</td>
              <td className="border-b p-1">{v.status ? `${v.status}${v.enabled ? "" : ", выкл"}` : "нет страницы выставок"}</td>
              <td className="border-b p-1">{v.last_run_at ? `${new Date(v.last_run_at).toISOString().slice(0, 16)} ${v.last_run_status ?? ""}` : "—"}</td>
              <td className="border-b p-1">{v.active_n}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
