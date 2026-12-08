"use client";

import { useState, useTransition } from "react";
import { haversineKm, type BookingStatus } from "@cabdesk/shared";
import type { AssignableDriver } from "@/lib/bookings";
import {
  assignDriver, cancelBooking, markNoShow, returnToQueue, setFinalFare, updateBookingDetails,
  type ActionResult, type BookingEdit,
} from "../actions";

type Props = {
  bookingId: string;
  status: BookingStatus;
  pickup: { lat: number; lng: number };
  vehicleType: string;
  drivers: AssignableDriver[];
  edit: BookingEdit;
  fareFinal: number | null;
};

const btn = "rounded-md px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary = `${btn} bg-slate-900 text-white hover:bg-slate-700`;
const secondary = `${btn} border border-slate-300 bg-white hover:bg-slate-50`;
const danger = `${btn} border border-red-300 bg-white text-red-700 hover:bg-red-50`;
const field = "block w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900";

const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function BookingActions({ bookingId, status, pickup, vehicleType, drivers, edit, fareFinal }: Props) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [driverId, setDriverId] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ ...edit, pickupTime: toLocalInput(edit.pickupTime) });
  const [fare, setFare] = useState(fareFinal?.toString() ?? "");

  const act = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (!r.error) after?.();
    });

  const awaiting = status === "pending" || status === "offered" || status === "unallocated";
  const assigned = status === "accepted" || status === "driver_arrived";
  const editable = awaiting || assigned;

  // Nearest first; matching vehicle type first of all.
  const ranked = drivers
    .map((d) => ({ ...d, km: d.lat != null && d.lng != null ? haversineKm(pickup, { lat: d.lat, lng: d.lng }) : null }))
    .sort((a, b) => Number(b.vehicle_type === vehicleType) - Number(a.vehicle_type === vehicleType)
      || (a.km ?? Infinity) - (b.km ?? Infinity));

  return (
    <div className="space-y-5">
      {result?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{result.error}</p>}

      {(awaiting || assigned) && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{assigned ? "Reassign" : "Assign a driver"}</h3>
          {ranked.length === 0 ? (
            <p className="text-sm text-slate-500">No drivers are available right now.</p>
          ) : (
            <div className="flex gap-2">
              <select value={driverId} onChange={(e) => setDriverId(e.target.value)} className={field} aria-label="Driver">
                <option value="">Choose an available driver…</option>
                {ranked.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name ?? "Driver"} · {d.plate ?? "no vehicle"}
                    {d.km != null ? ` · ${d.km.toFixed(1)} km away` : ""}
                    {d.vehicle_type !== vehicleType ? ` · ${d.vehicle_type ?? "no"} vehicle` : ""}
                  </option>
                ))}
              </select>
              <button type="button" disabled={pending || !driverId} className={primary}
                onClick={() => act(() => assignDriver(bookingId, driverId), () => setDriverId(""))}>
                Assign
              </button>
            </div>
          )}
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        {(assigned || status === "unallocated") && (
          <button type="button" disabled={pending} className={secondary} onClick={() => act(() => returnToQueue(bookingId))}>
            {assigned ? "Return to queue" : "Retry auto-dispatch"}
          </button>
        )}
        {status === "driver_arrived" && (
          <button type="button" disabled={pending} className={secondary}
            onClick={() => confirm("Mark the passenger as a no-show?") && act(() => markNoShow(bookingId))}>
            No show
          </button>
        )}
        {editable && !editing && (
          <button type="button" className={secondary} onClick={() => setEditing(true)}>Edit details</button>
        )}
        {editable && !cancelling && (
          <button type="button" className={danger} onClick={() => setCancelling(true)}>Cancel booking</button>
        )}
      </div>

      {cancelling && (
        <section className="space-y-2 rounded-md border border-red-200 bg-red-50/50 p-3">
          <label className="block text-sm font-medium" htmlFor="cancel-reason">Reason for cancelling</label>
          <input id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} className={field}
            placeholder="e.g. Customer called to cancel" autoFocus maxLength={300} />
          <div className="flex gap-2">
            <button type="button" disabled={pending || !reason.trim()} className={`${btn} bg-red-700 text-white hover:bg-red-800`}
              onClick={() => act(() => cancelBooking(bookingId, reason), () => setCancelling(false))}>
              Cancel booking
            </button>
            <button type="button" className={secondary} onClick={() => setCancelling(false)}>Keep it</button>
          </div>
        </section>
      )}

      {editing && (
        <section className="space-y-3 rounded-md border border-slate-200 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">Passenger name
              <input className={field} value={form.passengerName} onChange={(e) => setForm({ ...form, passengerName: e.target.value })} />
            </label>
            <label className="block text-sm">Phone
              <input className={field} type="tel" value={form.passengerPhone} onChange={(e) => setForm({ ...form, passengerPhone: e.target.value })} />
            </label>
            <label className="block text-sm">Pickup time (empty = ASAP)
              <input className={field} type="datetime-local" value={form.pickupTime ?? ""} onChange={(e) => setForm({ ...form, pickupTime: e.target.value })} />
            </label>
            <label className="block text-sm">Fare estimate
              <input className={field} inputMode="decimal" value={form.fareEstimate} onChange={(e) => setForm({ ...form, fareEstimate: e.target.value })} />
            </label>
          </div>
          <label className="block text-sm">Notes
            <textarea className={field} rows={2} maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          <p className="text-xs text-slate-500">To change the route, cancel and rebook.</p>
          <div className="flex gap-2">
            <button type="button" disabled={pending} className={primary}
              onClick={() => act(() => updateBookingDetails(bookingId, {
                ...form, pickupTime: form.pickupTime ? new Date(form.pickupTime).toISOString() : null,
              }), () => setEditing(false))}>
              Save changes
            </button>
            <button type="button" className={secondary} onClick={() => setEditing(false)}>Discard</button>
          </div>
        </section>
      )}

      {status === "completed" && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Correct the final fare</h3>
          <div className="flex gap-2">
            <input className={field} inputMode="decimal" value={fare} onChange={(e) => setFare(e.target.value)} aria-label="Final fare" />
            <button type="button" disabled={pending} className={primary} onClick={() => act(() => setFinalFare(bookingId, fare))}>Save</button>
          </div>
          <p className="text-xs text-slate-500">Refunds come with payments (build step 8).</p>
        </section>
      )}

      {status === "on_trip" && <p className="text-sm text-slate-500">Trip in progress. The driver completes it from the app.</p>}
    </div>
  );
}
