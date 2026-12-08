import type { Tariff } from "./types";

export type FareInput = {
  tariff: Pick<Tariff, "base" | "per_km" | "per_minute" | "minimum">;
  distanceKm: number;
  durationMin: number;
};

export type FareBreakdown = {
  base: number;
  distance: number;
  time: number;
  minimumApplied: boolean;
  total: number;
};

/** Fares are quoted to the nearest 10p (or 0.10 of the operator's currency). */
export const roundFare = (x: number) => Math.round(x * 10) / 10;

/**
 * Base + distance + time, never below the tariff minimum.
 * Surcharges, waiting time and zones are added in build step 7.
 */
export function estimateFare({ tariff, distanceKm, durationMin }: FareInput): FareBreakdown {
  const base = Number(tariff.base);
  const distance = Number(tariff.per_km) * Math.max(0, distanceKm);
  const time = Number(tariff.per_minute) * Math.max(0, durationMin);
  const raw = base + distance + time;
  const minimum = Number(tariff.minimum);
  return {
    base, distance, time,
    minimumApplied: raw < minimum,
    total: roundFare(Math.max(raw, minimum)),
  };
}

export const formatMoney = (amount: number | null | undefined, currency = "GBP", locale = "en-GB") =>
  amount == null ? "–" : new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(amount));

/**
 * Tariff and surcharges for one trip, as worked out by the database
 * (pricing_context / driver_trip_pricing). The driver app's meter prices
 * distance and time with it.
 */
export type PricingContext = {
  tariff_id: string; tariff_name: string; vehicle_type: string;
  base: number; per_km: number; per_minute: number; minimum: number; waiting_per_minute: number;
  multiplier: number;
  extras: { name: string; amount: number }[];
  surcharges: ({ name: string; multiplier: number } | { name: string; amount: number })[];
  trip_started_at?: string;
  waiting_min?: number;
};

/**
 * The fare for a distance, time and waiting time. Must match fare_total() in
 * supabase/migrations/20261208000005_pricing.sql (checked by the parity tests):
 * max(base + km + minutes + waiting, minimum) x multipliers + fixed extras, to 0.10.
 */
export function meterFare(ctx: PricingContext, m: { distanceKm: number; durationMin: number; waitingMin?: number }): number {
  const metered = Math.max(
    Number(ctx.base) + Number(ctx.per_km) * Math.max(0, m.distanceKm) + Number(ctx.per_minute) * Math.max(0, m.durationMin)
      + Number(ctx.waiting_per_minute) * Math.max(0, m.waitingMin ?? 0),
    Number(ctx.minimum));
  const extras = ctx.extras.reduce((sum, e) => sum + Number(e.amount), 0);
  return roundFare(metered * Number(ctx.multiplier) + extras);
}
