"use client";

import { useActionState, useMemo, useState } from "react";
import {
  approximateRoute, estimateFare, formatMoney, PAYMENT_METHODS,
  type BookingInput, type Place, type Tariff,
} from "@cabdesk/shared";
import { AddressInput } from "@/components/address-input";
import { useQuote } from "@/lib/use-quote";
import { createBooking, type CreateBookingState } from "../actions";

const PAYMENT_LABELS = { cash: "Cash", card: "Card", account: "Account" } as const;

const inputCls = (err?: string) =>
  `mt-1 block w-full rounded-md border px-3 py-2 focus:outline-none focus:ring-1 ${
    err ? "border-red-500 focus:ring-red-500" : "border-slate-300 focus:border-slate-900 focus:ring-slate-900"}`;

/** datetime-local works in the browser's time zone; convert to an absolute ISO time. */
const localToIso = (v: string) => (v ? new Date(v).toISOString() : null);

export function BookingForm({ tariffs, currency }: { tariffs: Tariff[]; currency: string }) {
  const vehicleTypes = useMemo(() => [...new Set(tariffs.map((t) => t.vehicle_type))], [tariffs]);
  const [input, setInput] = useState<BookingInput>({
    passengerName: "", passengerPhone: "", pickup: null, dropoff: null, stops: [],
    pickupTime: null, vehicleType: vehicleTypes[0] ?? "saloon", paymentMethod: "cash", notes: "",
  });
  const [stops, setStops] = useState<(Place | null)[]>([]);
  const [when, setWhen] = useState<"asap" | "later">("asap");
  const [laterValue, setLaterValue] = useState("");
  const [state, action, pending] = useActionState<CreateBookingState, FormData>(createBooking, { errors: {}, formError: null });
  const e = state.errors;

  const set = <K extends keyof BookingInput>(k: K, v: BookingInput[K]) => setInput((s) => ({ ...s, [k]: v }));
  const chosenStops = stops.filter((s): s is Place => s !== null);
  const payload: BookingInput = {
    ...input,
    stops: chosenStops,
    pickupTime: when === "later" ? localToIso(laterValue) : null,
  };

  const tariff = tariffs.find((t) => t.vehicle_type === input.vehicleType);
  const points = input.pickup && input.dropoff ? [input.pickup, ...chosenStops, input.dropoff] : null;
  const quote = useQuote(points, payload.pickupTime);
  const server = quote.quotes?.find((q) => q.vehicle_type === input.vehicleType);
  // Shown straight away and if the server can't be reached; the server price (with surcharges) replaces it.
  const local = tariff && points
    ? (() => {
        const route = approximateRoute(points);
        return { ...route, fare: estimateFare({ tariff, ...route }) };
      })()
    : null;

  return (
    <form action={action} className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <input type="hidden" name="booking" value={JSON.stringify(payload)} />
      <div className="space-y-6">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold text-slate-900">Passenger</legend>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Name</span>
            <input value={input.passengerName} onChange={(ev) => set("passengerName", ev.target.value)}
              className={inputCls(e.passengerName)} aria-invalid={!!e.passengerName} autoFocus />
            {e.passengerName && <span className="mt-1 block text-sm text-red-700">{e.passengerName}</span>}
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Phone</span>
            <input type="tel" value={input.passengerPhone} onChange={(ev) => set("passengerPhone", ev.target.value)}
              placeholder="+44 7700 900123" className={inputCls(e.passengerPhone)} aria-invalid={!!e.passengerPhone} />
            {e.passengerPhone && <span className="mt-1 block text-sm text-red-700">{e.passengerPhone}</span>}
          </label>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="mb-2 text-sm font-semibold text-slate-900">Journey</legend>
          <AddressInput label="Pickup" value={input.pickup} onChange={(p) => set("pickup", p)} error={e.pickup} />
          {stops.map((s, i) => (
            <div key={i} className="flex items-start gap-2">
              <div className="flex-1">
                <AddressInput label={`Stop ${i + 1}`} value={s}
                  onChange={(p) => setStops((all) => all.map((x, j) => (j === i ? p : x)))} />
              </div>
              <button type="button" onClick={() => setStops((all) => all.filter((_, j) => j !== i))}
                className="mt-7 rounded-md px-2 py-2 text-sm text-slate-600 hover:bg-slate-100">Remove</button>
            </div>
          ))}
          {e.stops && <p className="text-sm text-red-700">{e.stops}</p>}
          {stops.length < 5 && (
            <button type="button" onClick={() => setStops((all) => [...all, null])}
              className="text-sm font-medium text-slate-700 underline-offset-2 hover:underline">+ Add a stop</button>
          )}
          <AddressInput label="Drop-off (optional)" value={input.dropoff} onChange={(p) => set("dropoff", p)} error={e.dropoff} />
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-semibold text-slate-900">Details</legend>
          <div>
            <span className="text-sm font-medium text-slate-700">When</span>
            <div className="mt-1 flex rounded-md border border-slate-300 p-0.5" role="radiogroup" aria-label="When">
              {(["asap", "later"] as const).map((w) => (
                <button key={w} type="button" role="radio" aria-checked={when === w} onClick={() => setWhen(w)}
                  className={`flex-1 rounded px-3 py-1.5 text-sm ${when === w ? "bg-slate-900 text-white" : "text-slate-700"}`}>
                  {w === "asap" ? "ASAP" : "Later"}
                </button>
              ))}
            </div>
            {when === "later" && (
              <input type="datetime-local" value={laterValue} onChange={(ev) => setLaterValue(ev.target.value)}
                aria-label="Pickup time" className={inputCls(e.pickupTime)} />
            )}
            {e.pickupTime && <span className="mt-1 block text-sm text-red-700">{e.pickupTime}</span>}
          </div>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Vehicle</span>
            <select value={input.vehicleType} onChange={(ev) => set("vehicleType", ev.target.value)} className={inputCls(e.vehicleType)}>
              {tariffs.map((t) => <option key={t.id} value={t.vehicle_type}>{t.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Payment</span>
            <select value={input.paymentMethod} onChange={(ev) => set("paymentMethod", ev.target.value as BookingInput["paymentMethod"])}
              className={inputCls(e.paymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_LABELS[m]}</option>)}
            </select>
          </label>
          <label className="block sm:col-span-3">
            <span className="text-sm font-medium text-slate-700">Notes for the driver</span>
            <textarea value={input.notes} onChange={(ev) => set("notes", ev.target.value)} rows={2} maxLength={500}
              placeholder="e.g. 2 large suitcases, ring on arrival" className={inputCls(e.notes)} />
          </label>
        </fieldset>
      </div>

      <aside className="h-fit space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:sticky lg:top-6">
        <h2 className="text-sm font-semibold">Fare estimate</h2>
        {server ? (
          <>
            <div className="text-3xl font-semibold tabular-nums" data-testid="fare-estimate">{formatMoney(Number(server.fare), currency)}</div>
            <p className="text-sm text-slate-600">
              About {Number(server.distance_km).toFixed(1)} km, {Math.round(Number(server.duration_min))} min ({server.tariff_name} tariff).
            </p>
            {server.surcharges.length > 0 && (
              <ul className="text-sm text-amber-800" aria-label="Surcharges">
                {server.surcharges.map((x) => (
                  <li key={x.name}>{x.name}: {"multiplier" in x ? `×${Number(x.multiplier)}` : `+${formatMoney(Number(x.amount), currency)}`}</li>
                ))}
              </ul>
            )}
            <p className="text-xs text-slate-500">Estimate from the straight-line route. The driver&apos;s meter sets the final fare.</p>
          </>
        ) : local ? (
          <>
            <div className="text-3xl font-semibold tabular-nums text-slate-400" data-testid="fare-estimate">{formatMoney(local.fare.total, currency)}</div>
            <p className="text-sm text-slate-600">
              {quote.error ? "Couldn't check surcharges; this is the base tariff only." : "Checking surcharges…"}
            </p>
          </>
        ) : (
          <p className="text-sm text-slate-500">Choose a pickup and drop-off to see an estimate. Without a drop-off the meter decides.</p>
        )}
        {state.formError && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{state.formError}</p>}
        <button type="submit" disabled={pending}
          className="w-full rounded-md bg-slate-900 px-3 py-2.5 font-medium text-white hover:bg-slate-700 disabled:opacity-60">
          {pending ? "Booking…" : when === "asap" ? "Book now" : "Book for later"}
        </button>
      </aside>
    </form>
  );
}
