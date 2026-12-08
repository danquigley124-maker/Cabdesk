import type { LatLng } from "./types";

const EARTH_RADIUS_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Roads are longer than straight lines; used only when no routing API is configured. */
export const ROAD_FACTOR = 1.3;
/** Average urban speed for the same fallback. */
export const FALLBACK_SPEED_KMH = 25;

/** Rough road distance and duration through the given points, without a routing API. */
export function approximateRoute(points: LatLng[]): { distanceKm: number; durationMin: number } {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1]!, points[i]!);
  const distanceKm = km * ROAD_FACTOR;
  return { distanceKm, durationMin: (distanceKm / FALLBACK_SPEED_KMH) * 60 };
}

export const isValidLatLng = (p: Partial<LatLng> | null | undefined): p is LatLng =>
  !!p && typeof p.lat === "number" && typeof p.lng === "number" &&
  Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
