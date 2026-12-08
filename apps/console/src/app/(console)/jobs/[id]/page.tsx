import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatMoney, type Stop } from "@cabdesk/shared";
import { LiveRefresh } from "@/components/live-refresh";
import { StatusBadge } from "@/components/status-badge";
import { requireStaff } from "@/lib/auth";
import { assignableDrivers, driverNames, fareAdjustments, getBooking } from "@/lib/bookings";
import { BookingActions } from "./booking-actions";
import { FareAdjustments } from "./fare-adjustments";
import { describeEvent } from "./timeline";

type Meter = {
  source: "gps" | "estimate"; distance_km: number; duration_min: number; waiting_min: number | null; fare: number;
  pricing: { tariff_name: string; surcharges: ({ name: string; multiplier: number } | { name: string; amount: number })[] } | null;
};

export const metadata: Metadata = { title: "Booking · CabDesk" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAYMENT = { cash: "Cash", card: "Card", account: "Account" } as const;

export default async function BookingPage({ params }: PageProps<"/jobs/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const { operator } = await requireStaff();
  const found = await getBooking(operator.id, id);
  if (!found) notFound();
  const { booking: b, events } = found;

  const driverIds = [...new Set(events.flatMap((e) => {
    const p = e.payload as Record<string, unknown>;
    return [p.from, p.to, p.driver_id].filter((x): x is string => typeof x === "string" && UUID.test(x));
  }))];
  const [names, drivers, adjustments] = await Promise.all([
    driverNames(driverIds), assignableDrivers(operator.id), fareAdjustments(operator.id, { bookingId: b.id }),
  ]);
  const meter = (b as { meter?: Meter | null }).meter ?? null;

  const tz = operator.timezone;
  const fmt = (iso: string, withDate = true) => new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, hour: "2-digit", minute: "2-digit", second: withDate ? undefined : "2-digit",
    ...(withDate ? { weekday: "short", day: "numeric", month: "short" } : {}),
  }).format(new Date(iso));
  const money = (x: number | null) => formatMoney(x, operator.currency);
  const stops = (b.stops ?? []) as Stop[];

  return (
    <div className="mx-auto max-w-6xl p-8">
      <LiveRefresh operatorId={operator.id} bookingId={b.id} />
      <Link href="/jobs" className="text-sm text-slate-600 hover:underline">← Jobs</Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Booking #{b.number}</h1>
        <StatusBadge status={b.status} />
        {b.status === "unallocated" && <span className="text-sm text-red-700">No driver accepted it. Assign one manually.</span>}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
              <div><dt className="text-slate-500">Passenger</dt><dd className="font-medium">{b.passenger_name ?? "—"}</dd>
                <dd>{b.passenger_phone ? <a className="text-slate-700 underline-offset-2 hover:underline" href={`tel:${b.passenger_phone}`}>{b.passenger_phone}</a> : "—"}</dd>
                {b.passenger_id && <dd className="text-xs text-slate-500">Has the passenger app</dd>}</div>
              <div><dt className="text-slate-500">Pickup time</dt><dd className="font-medium">{b.pickup_time ? fmt(b.pickup_time) : "ASAP"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-slate-500">Route</dt>
                <dd>
                  <ol className="mt-1 space-y-1">
                    <li><span className="mr-2 inline-block w-14 text-xs text-slate-500">Pickup</span>{b.pickup_address}</li>
                    {stops.map((s, i) => <li key={i}><span className="mr-2 inline-block w-14 text-xs text-slate-500">Stop {i + 1}</span>{s.address}</li>)}
                    <li><span className="mr-2 inline-block w-14 text-xs text-slate-500">Drop-off</span>{b.dropoff_address ?? "As directed"}</li>
                  </ol>
                </dd></div>
              <div><dt className="text-slate-500">Vehicle</dt><dd className="font-medium capitalize">{b.vehicle_type}</dd></div>
              <div><dt className="text-slate-500">Payment</dt><dd className="font-medium">{PAYMENT[b.payment_method]}</dd></div>
              <div><dt className="text-slate-500">Fare</dt>
                <dd className="font-medium">{b.fare_final != null ? `${money(b.fare_final)} final` : `${money(b.fare_estimate)} estimate`}</dd></div>
              <div><dt className="text-slate-500">Driver</dt>
                <dd className="font-medium">{b.driver ? `${b.driver.profiles?.name ?? "Driver"} · ${b.driver.vehicles?.plate ?? ""}` : "—"}</dd>
                {b.driver?.profiles?.phone && <dd><a className="text-slate-700 hover:underline" href={`tel:${b.driver.profiles.phone}`}>{b.driver.profiles.phone}</a></dd>}</div>
              {b.notes && <div className="sm:col-span-2"><dt className="text-slate-500">Notes</dt><dd className="whitespace-pre-wrap">{b.notes}</dd></div>}
              {b.cancel_reason && <div className="sm:col-span-2"><dt className="text-slate-500">Reason</dt><dd>{b.cancel_reason}</dd></div>}
            </dl>
          </section>

          {meter && (
            <section className="rounded-lg border border-slate-200 bg-white p-5" aria-label="Meter">
              <h2 className="mb-3 text-sm font-semibold">Meter</h2>
              <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Distance</dt><dd className="font-medium">{Number(meter.distance_km).toFixed(1)} km</dd></div>
                <div><dt className="text-slate-500">Time</dt><dd className="font-medium">{Math.round(Number(meter.duration_min))} min</dd></div>
                <div><dt className="text-slate-500">Waiting</dt><dd className="font-medium">{Math.round(Number(meter.waiting_min ?? 0))} min</dd></div>
                <div><dt className="text-slate-500">Metered fare</dt><dd className="font-medium">{money(Number(meter.fare))}</dd></div>
              </dl>
              <p className="mt-3 text-xs text-slate-500">
                {meter.source === "gps" ? "Measured from the driver's GPS trail" : "Not enough GPS points: priced from the booked route"}
                {meter.pricing ? ` · ${meter.pricing.tariff_name} tariff` : ""}
                {meter.pricing?.surcharges.length ? ` · ${meter.pricing.surcharges.map((x) => x.name).join(", ")}` : ""}
              </p>
            </section>
          )}

          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold">Timeline</h2>
            <ol className="relative space-y-3 border-l border-slate-200 pl-5">
              {events.map((e) => (
                <li key={e.id} className="text-sm">
                  <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-slate-300" aria-hidden />
                  <div>{describeEvent(e, (x) => (typeof x === "string" ? names[x] ?? "a driver" : "a driver"))}</div>
                  <div className="text-xs text-slate-500">
                    {fmt(e.created_at)} · {e.actor ? `${e.actor.name ?? "Someone"} (${e.actor.role})` : "System"}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="h-fit space-y-6 rounded-lg border border-slate-200 bg-white p-5">
          <FareAdjustments bookingId={b.id} items={adjustments} currency={operator.currency} />
          <h2 className="text-sm font-semibold">Actions</h2>
          <BookingActions
            bookingId={b.id} status={b.status} pickup={{ lat: b.pickup_lat, lng: b.pickup_lng }}
            vehicleType={b.vehicle_type} drivers={drivers} fareFinal={b.fare_final}
            edit={{
              passengerName: b.passenger_name ?? "", passengerPhone: b.passenger_phone ?? "", notes: b.notes ?? "",
              pickupTime: b.pickup_time, fareEstimate: b.fare_estimate?.toString() ?? "",
            }}
          />
        </aside>
      </div>
    </div>
  );
}
