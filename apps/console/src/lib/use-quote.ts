"use client";

import { useEffect, useState } from "react";
import type { LatLng } from "@cabdesk/shared";
import { createClient } from "@/lib/supabase/client";

export type Quote = {
  vehicle_type: string; tariff_name: string; fare: number; distance_km: number; duration_min: number;
  surcharges: ({ name: string; multiplier: number } | { name: string; amount: number })[];
};

/**
 * Prices a route for every vehicle type with the database's quote_fares, so
 * the form shows exactly what the booking will be saved with: tariff, zone and
 * time-of-day surcharges included. Waits 300 ms after the last change.
 */
export function useQuote(points: LatLng[] | null, pickupTime: string | null) {
  const key = points ? JSON.stringify([points.map((p) => [p.lat, p.lng]), pickupTime]) : null;
  const [result, setResult] = useState<{ key: string; quotes: Quote[] | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    let stop = false;
    const [pts, at] = JSON.parse(key) as [[number, number][], string | null];
    const t = setTimeout(async () => {
      const { data, error } = await createClient().rpc("quote_fares", {
        p_points: pts.map(([lat, lng]) => ({ lat, lng })), p_pickup_time: at,
      });
      if (!stop) setResult({ key, quotes: error ? null : (data as Quote[]), error: error?.message ?? null });
    }, 300);
    return () => { stop = true; clearTimeout(t); };
  }, [key]);

  if (!key) return { loading: false, quotes: null, error: null };
  if (result?.key !== key) return { loading: true, quotes: null, error: null };
  return { loading: false, quotes: result.quotes, error: result.error };
}
