// Dispatch ranking with road ETAs, and one dispatch run for the `dispatch` Edge Function.
// No imports, so it runs unchanged in Deno (Edge Functions) and Node (tests).
//
// The database (dispatch_candidates) already filters and ranks drivers by straight-line
// distance. When a Google Maps key is set, the nearest five are re-ranked by
// driving time, using the same rule: ETA in 1-minute bands, then the driver
// who has waited longest since their last job.

export interface Candidate {
  driver_id: string;
  distance_m: number;
  idle_s: number | null;   // null = no job yet this shift: counts as waiting longest
  lat: number;
  lng: number;
  rank: number;
}
export interface RankedCandidate extends Candidate {
  eta_s: number;
  eta_source: "route" | "estimate";
}
export interface LatLng { lat: number; lng: number }

export const ETA_BAND_S = 60;
// Used when a route ETA is missing: same assumptions as the console estimate
// (road distance ~1.3x straight line, 25 km/h in town).
const ROAD_FACTOR = 1.3;
const TOWN_SPEED_MPS = 25 / 3.6;

export function estimateEtaSeconds(distanceM: number): number {
  return Math.round((distanceM * ROAD_FACTOR) / TOWN_SPEED_MPS);
}

export function rankCandidates(candidates: Candidate[], etas: Map<string, number>): RankedCandidate[] {
  return candidates
    .map((c): RankedCandidate => {
      const route = etas.get(c.driver_id);
      return route != null
        ? { ...c, eta_s: route, eta_source: "route" }
        : { ...c, eta_s: estimateEtaSeconds(c.distance_m), eta_source: "estimate" };
    })
    .sort((a, b) =>
      Math.floor(a.eta_s / ETA_BAND_S) - Math.floor(b.eta_s / ETA_BAND_S)
      || (b.idle_s ?? Infinity) - (a.idle_s ?? Infinity)
      || a.eta_s - b.eta_s
      || a.driver_id.localeCompare(b.driver_id));
}

// Google Routes API (the successor to the Directions / Distance Matrix APIs):
// driving time from each driver to the pickup, with traffic. Returns an empty
// map on any failure so dispatch falls back to distance instead of stalling.
export async function routeEtas(
  apiKey: string, pickup: LatLng, candidates: Candidate[], fetchImpl: typeof fetch = fetch,
): Promise<Map<string, number>> {
  const etas = new Map<string, number>();
  if (candidates.length === 0) return etas;
  const point = (p: LatLng) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } });
  try {
    const res = await fetchImpl("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "originIndex,duration,condition",
      },
      body: JSON.stringify({
        origins: candidates.map(point),
        destinations: [point(pickup)],
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return etas;
    const rows = (await res.json()) as { originIndex?: number; duration?: string; condition?: string }[];
    for (const row of rows) {
      const c = candidates[row.originIndex ?? 0];   // zero indexes are omitted from the JSON
      const secs = /^(\d+(?:\.\d+)?)s$/.exec(row.duration ?? "");
      if (c && secs && row.condition === "ROUTE_EXISTS") etas.set(c.driver_id, Math.round(Number(secs[1])));
    }
  } catch {
    // network error or timeout: fall back to distance
  }
  return etas;
}

export interface DispatchDeps {
  rpc<T>(name: string, args: Record<string, unknown>): Promise<T>;
  pickup(bookingId: string): Promise<LatLng | null>;
  // Present only when a Google Maps key is configured.
  etas?: (pickup: LatLng, candidates: Candidate[]) => Promise<Map<string, number>>;
}
export interface DispatchResult { expired: number; unallocated: number; offered: number; ranking: "eta" | "distance" }

// One dispatch run. Without ETAs the database does everything in one call.
// With ETAs: housekeeping first, then each due booking is offered to the best
// driver by road time; dispatch_offer re-checks everything under row locks,
// so if the driver has just been taken the next one is tried.
export async function runDispatch(deps: DispatchDeps): Promise<DispatchResult> {
  if (!deps.etas) {
    const r = await deps.rpc<Omit<DispatchResult, "ranking">>("dispatch_tick", { p_offer: true });
    return { ...r, ranking: "distance" };
  }
  const house = await deps.rpc<Omit<DispatchResult, "ranking">>("dispatch_tick", { p_offer: false });
  const due = await deps.rpc<string[]>("dispatch_due_bookings", { p_limit: 50 });
  let offered = 0;
  for (const bookingId of due) {
    const candidates = await deps.rpc<Candidate[]>("dispatch_candidates", { p_booking: bookingId, p_limit: 5 });
    if (candidates.length === 0) continue;
    const pickup = await deps.pickup(bookingId);
    const etas = pickup ? await deps.etas(pickup, candidates) : new Map<string, number>();
    for (const c of rankCandidates(candidates, etas)) {
      const offer = await deps.rpc<string | null>("dispatch_offer", { p_booking: bookingId, p_driver: c.driver_id });
      if (offer) { offered++; break; }
    }
  }
  return { expired: house.expired, unallocated: house.unallocated, offered, ranking: "eta" };
}
