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
