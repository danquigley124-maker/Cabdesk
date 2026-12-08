import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney } from "@cabdesk/shared";
import { LiveRefresh } from "@/components/live-refresh";
import { StatusBadge } from "@/components/status-badge";
import { requireStaff } from "@/lib/auth";
import { fareAdjustments, JOB_TAB_LABELS, JOB_TABS, listBookings, tabCounts, type JobTab } from "@/lib/bookings";

export const metadata: Metadata = { title: "Jobs · CabDesk" };

const fmtTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    .format(new Date(iso));

export default async function JobsPage({ searchParams }: PageProps<"/jobs">) {
  const { operator } = await requireStaff();
  const params = await searchParams;
  const tab: JobTab = JOB_TABS.includes(params.tab as JobTab) ? (params.tab as JobTab) : "waiting";
  const q = typeof params.q === "string" ? params.q : "";
  const releaseMin = operator.settings.prebook_release_min ?? 15;
  const [rows, counts, fareChanges] = await Promise.all([
    listBookings(operator.id, tab, q, releaseMin),
    tabCounts(operator.id, releaseMin),
    fareAdjustments(operator.id, { pendingOnly: true }),
  ]);
  const tz = operator.timezone;

  return (
    <div className="flex h-full flex-col">
      <LiveRefresh operatorId={operator.id} />
      <header className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-white px-8 py-5">
        <h1 className="text-2xl font-semibold">Jobs</h1>
        <form className="ml-auto" role="search">
          <input type="hidden" name="tab" value={tab} />
          <input name="q" defaultValue={q} placeholder="Search number, name, phone, address"
            aria-label="Search jobs"
            className="w-72 rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900" />
        </form>
        <Link href="/jobs/new" className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">
          New booking
        </Link>
        {fareChanges.length > 0 && (
          <div role="status" className="w-full rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-900">
            {fareChanges.length === 1 ? "A driver is" : `${fareChanges.length} drivers are`} asking to change a fare:{" "}
            {fareChanges.map((a, i) => (
              <span key={a.id}>{i > 0 && ", "}
                <Link className="font-medium underline" href={`/jobs/${a.booking_id}`}>#{a.booking?.number ?? "?"}</Link>
              </span>
            ))}
          </div>
        )}
      </header>

      <nav className="flex gap-1 border-b border-slate-200 bg-white px-6" aria-label="Job lists">
        {JOB_TABS.map((t) => (
          <Link key={t} href={{ pathname: "/jobs", query: { tab: t, ...(q ? { q } : {}) } }}
            aria-current={t === tab ? "page" : undefined}
            className={`border-b-2 px-3 py-2.5 text-sm font-medium ${t === tab ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {JOB_TAB_LABELS[t]}
            {t !== "done" && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs tabular-nums text-slate-600">{counts[t]}</span>}
          </Link>
        ))}
      </nav>

      <div className="min-h-0 flex-1 overflow-auto">
        {rows.length === 0 ? (
          <p className="p-8 text-slate-500">{q ? `No jobs match “${q}”.` : "No jobs here."}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-6 py-2 font-semibold">#</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Pickup</th>
                <th className="px-3 py-2 font-semibold">Passenger</th>
                <th className="px-3 py-2 font-semibold">Route</th>
                <th className="px-3 py-2 font-semibold">Driver</th>
                <th className="px-6 py-2 text-right font-semibold">Fare</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((b) => (
                <tr key={b.id} className="relative hover:bg-slate-50">
                  <td className="px-6 py-3 font-medium tabular-nums">
                    {/* Whole row is the link target via the stretched anchor. */}
                    <Link href={`/jobs/${b.id}`} className="after:absolute after:inset-0">#{b.number}</Link>
                  </td>
                  <td className="px-3 py-3"><StatusBadge status={b.status} /></td>
                  <td className="whitespace-nowrap px-3 py-3 text-slate-700">{b.pickup_time ? fmtTime(b.pickup_time, tz) : "ASAP"}</td>
                  <td className="px-3 py-3">
                    <div>{b.passenger_name ?? "—"}</div>
                    <div className="text-xs text-slate-500">{b.passenger_phone}</div>
                  </td>
                  <td className="max-w-md px-3 py-3">
                    <div className="truncate">{b.pickup_address}</div>
                    <div className="truncate text-xs text-slate-500">→ {b.dropoff_address ?? "As directed"}</div>
                  </td>
                  <td className="px-3 py-3">
                    {b.driver ? <>{b.driver.profiles?.name}<div className="text-xs text-slate-500">{b.driver.vehicles?.plate}</div></> : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-6 py-3 text-right tabular-nums">{formatMoney(b.fare_final ?? b.fare_estimate, operator.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
