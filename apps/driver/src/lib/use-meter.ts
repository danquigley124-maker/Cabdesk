import { meterFare, type PricingContext } from "@cabdesk/shared";
import { useEffect, useState } from "react";
import { ensureMeter, readMeter } from "./meter";
import { supabase } from "./supabase";

export type LiveMeter = { fare: number; km: number; minutes: number; waitingMin: number; ctx: PricingContext };

/**
 * The running fare while a trip is on: the office's tariff and surcharges
 * (fetched once) priced against the distance the phone has measured and the
 * time since the trip started. Refreshes every 5 seconds.
 */
export function useLiveMeter(bookingId: string, active: boolean): LiveMeter | null {
  const [ctx, setCtx] = useState<PricingContext | null>(null);
  const [meter, setMeter] = useState<LiveMeter | null>(null);

  useEffect(() => {
    if (!active) return;
    let stop = false;
    void ensureMeter(bookingId);
    void supabase.rpc("driver_trip_pricing", { p_booking: bookingId }).then(({ data }) => {
      if (!stop && data) setCtx(data as PricingContext);
    });
    return () => { stop = true; };
  }, [bookingId, active]);

  useEffect(() => {
    if (!active || !ctx) return;
    let stop = false;
    const tick = async () => {
      const m = await readMeter();
      if (stop) return;
      const km = m?.bookingId === bookingId ? m.km : 0;
      const started = ctx.trip_started_at ? Date.parse(ctx.trip_started_at) : Date.now();
      const minutes = Math.max(0, (Date.now() - started) / 60_000);
      const waitingMin = Number(ctx.waiting_min ?? 0);
      setMeter({ fare: meterFare(ctx, { distanceKm: km, durationMin: minutes, waitingMin }), km, minutes, waitingMin, ctx });
    };
    void tick();
    const t = setInterval(() => void tick(), 5_000);
    return () => { stop = true; clearInterval(t); };
  }, [bookingId, active, ctx]);

  return active ? meter : null;
}
