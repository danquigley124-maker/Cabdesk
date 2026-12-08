"use client";

import { useState, useTransition } from "react";
import { formatMoney } from "@cabdesk/shared";
import type { FareAdjustment } from "@/lib/bookings";
import { decideFareAdjustment, type ActionResult } from "../actions";

/** A driver's request to change the final fare, with Approve / Turn down for the office. */
export function FareAdjustments({ bookingId, items, currency }: { bookingId: string; items: FareAdjustment[]; currency: string }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [result, setResult] = useState<ActionResult | null>(null);
  if (items.length === 0) return null;
  const money = (x: number | null) => formatMoney(x == null ? null : Number(x), currency);

  return (
    <section className="space-y-3" aria-label="Fare change requests">
      <h3 className="text-sm font-semibold">Fare change requests</h3>
      {items.map((a) => (
        <div key={a.id} className={`rounded-md border p-3 text-sm ${a.status === "pending" ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}>
          <div className="font-medium">{money(a.current_fare)} → {money(a.requested_fare)}</div>
          <div className="text-slate-700">“{a.reason}” · {a.requester?.name ?? "Driver"}</div>
          {a.status === "pending" ? (
            <div className="mt-2 space-y-2">
              <input className="block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" placeholder="Note for the driver (optional)"
                value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} aria-label="Note for the driver" />
              <div className="flex gap-2">
                <button type="button" disabled={pending} className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                  onClick={() => start(async () => setResult(await decideFareAdjustment(bookingId, a.id, true, note)))}>Approve</button>
                <button type="button" disabled={pending} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium hover:bg-slate-50 disabled:opacity-50"
                  onClick={() => start(async () => setResult(await decideFareAdjustment(bookingId, a.id, false, note)))}>Turn down</button>
              </div>
            </div>
          ) : (
            <div className="mt-1 text-xs text-slate-500">
              {a.status === "approved" ? "Approved" : "Turned down"}{a.decision_note ? ` · “${a.decision_note}”` : ""}
            </div>
          )}
        </div>
      ))}
      {result?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{result.error}</p>}
    </section>
  );
}
