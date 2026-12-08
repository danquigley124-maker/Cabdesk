"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BOOKING_STATUS_LABELS } from "@cabdesk/shared";
import { LiveMap } from "@/components/live-map";
import {
  awaitingBookings, DISPLAY_LABELS, DISPLAY_STATES, displayState, fleetCounts, sortDrivers,
  type FleetDriver, type MapBooking,
} from "@/lib/fleet";
import { useLiveFleet, type Connection } from "@/lib/use-live-fleet";

const DOT: Record<string, string> = {
  available: "bg-[var(--status-available)]",
  offered: "bg-[var(--status-offered)]",
  busy: "bg-[var(--status-busy)]",
  stale: "bg-white ring-1 ring-dashed ring-[var(--status-stale)]",
  offline: "bg-[var(--status-offline)]",
};

const CONNECTION: Record<Connection, { label: string; cls: string }> = {
  connecting: { label: "Connecting…", cls: "bg-slate-100 text-slate-600" },
  live: { label: "Live", cls: "bg-green-50 text-green-800" },
  polling: { label: "Reconnecting · refreshing every 10 s", cls: "bg-amber-50 text-amber-800" },
};

const ago = (iso: string | null, now: number) => {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
};

export function FleetView({ operatorId, initial, renderedAt, styleUrl }: {
  operatorId: string;
  renderedAt: number;
  initial: { drivers: FleetDriver[]; bookings: MapBooking[] };
  styleUrl: string | null;
}) {
  const { drivers, bookings, connection, now } = useLiveFleet(operatorId, initial, renderedAt);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const driverList = useMemo(() => sortDrivers(drivers.values(), now), [drivers, now]);
  const bookingList = useMemo(() => [...bookings.values()], [bookings]);
  const waiting = useMemo(() => awaitingBookings(bookingList), [bookingList]);
  const counts = useMemo(() => fleetCounts(drivers.values(), now), [drivers, now]);
  const conn = CONNECTION[connection];

  return (
    <div className="flex h-full">
      <div className="relative min-w-0 flex-1">
        <LiveMap
          drivers={driverList} bookings={bookingList} now={now}
          selectedId={selectedId} onSelect={setSelectedId} styleUrl={styleUrl}
        />
        <div className={`absolute right-3 top-3 rounded-full px-3 py-1 text-xs font-medium shadow ${conn.cls}`}
             role="status">
          {conn.label}
        </div>
      </div>

      <aside className="flex w-80 shrink-0 flex-col border-l border-slate-200 bg-white">
        {/* Counts double as the map legend. */}
        <ul className="grid grid-cols-5 border-b border-slate-200 text-center" aria-label="Driver status counts">
          {DISPLAY_STATES.map((s) => (
            <li key={s} className="px-1 py-3">
              <div className="text-xl font-semibold tabular-nums">{counts[s]}</div>
              <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-slate-500">
                <span className={`inline-block h-2 w-2 rounded-full ${DOT[s]}`} aria-hidden />
                {DISPLAY_LABELS[s]}
              </div>
            </li>
          ))}
        </ul>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <section aria-labelledby="waiting-h">
            <h2 id="waiting-h" className="sticky top-0 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Waiting for a driver ({waiting.length})
            </h2>
            {waiting.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">Nothing waiting.</p>}
            <ul>
              {waiting.map((b) => (
                <li key={b.id}>
                  <button
                    type="button" onClick={() => setSelectedId(b.id)}
                    aria-pressed={selectedId === b.id}
                    className={`w-full border-b border-slate-100 px-4 py-2.5 text-left hover:bg-slate-50 ${selectedId === b.id ? "bg-slate-100" : ""}`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">#{b.number} {b.passenger_name ?? ""}</span>
                      <span className={`text-xs font-medium ${b.status === "unallocated" ? "text-red-700" : "text-slate-500"}`}>
                        {BOOKING_STATUS_LABELS[b.status]}
                      </span>
                    </div>
                    <div className="truncate text-sm text-slate-600">{b.pickup_address}</div>
                    {b.pickup_time && (
                      <div className="text-xs text-slate-500">
                        Pickup {new Date(b.pickup_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </div>
                    )}
                  </button>
                  {selectedId === b.id && (
                    <Link href={`/jobs/${b.id}`} className="block border-b border-slate-100 bg-slate-100 px-4 pb-2.5 text-sm font-medium text-slate-900 underline-offset-2 hover:underline">
                      Open booking #{b.number} →
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="drivers-h">
            <h2 id="drivers-h" className="sticky top-0 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Drivers ({driverList.length})
            </h2>
            <ul>
              {driverList.map((d) => {
                const state = displayState(d, now);
                const job = bookingList.find((b) => b.driver_id === d.id);
                return (
                  <li key={d.id}>
                    <button
                      type="button" onClick={() => setSelectedId(d.id)}
                      aria-pressed={selectedId === d.id}
                      className={`flex w-full items-start gap-3 border-b border-slate-100 px-4 py-2.5 text-left hover:bg-slate-50 ${selectedId === d.id ? "bg-slate-100" : ""}`}
                    >
                      <span className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${DOT[state]}`} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate font-medium">{d.name ?? "Unnamed driver"}</span>
                          <span className="shrink-0 text-xs text-slate-500">{DISPLAY_LABELS[state]}</span>
                        </span>
                        <span className="block truncate text-sm text-slate-600">
                          {d.plate ?? "No vehicle"}{d.vehicle ? ` · ${d.vehicle}` : ""}
                        </span>
                        <span className="block text-xs text-slate-500">
                          {job ? `Job #${job.number} · ${BOOKING_STATUS_LABELS[job.status]}` : `Location ${ago(d.location_updated_at, now)}`}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </aside>
    </div>
  );
}
