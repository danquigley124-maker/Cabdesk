import { isActive, isAwaitingDriver, type BookingStatus, type DriverStatus } from "@cabdesk/shared";

/** Same freshness rule as dispatch (spec section 4): no fix for 60 s = not dispatchable. */
export const STALE_AFTER_MS = 60_000;
/** Pre-booked jobs show on the map this long before pickup. */
export const PREBOOK_VISIBLE_MS = 60 * 60_000;

export type FleetDriver = {
  id: string;
  status: DriverStatus;
  lat: number | null;
  lng: number | null;
  heading: number | null;
  location_updated_at: string | null;
  vehicle_id: string | null;
  name: string | null;
  phone: string | null;
  plate: string | null;
  vehicle: string | null;      // "Silver Toyota Prius+"
  vehicle_type: string | null;
};

export type MapBooking = {
  id: string;
  number: number;
  status: BookingStatus;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  pickup_time: string | null;
  passenger_name: string | null;
  driver_id: string | null;
};

export type DisplayState = DriverStatus | "stale";

export const DISPLAY_STATES: readonly DisplayState[] = ["available", "offered", "busy", "stale", "offline"];

export const DISPLAY_LABELS: Record<DisplayState, string> = {
  available: "Available",
  offered: "Offered",
  busy: "Busy",
  stale: "No signal",
  offline: "Offline",
};

export function displayState(d: Pick<FleetDriver, "status" | "location_updated_at" | "lat">, now: number): DisplayState {
  if (d.status === "offline") return "offline";
  if (d.lat == null || !d.location_updated_at) return "stale";
  return now - Date.parse(d.location_updated_at) > STALE_AFTER_MS ? "stale" : d.status;
}

export function fleetCounts(drivers: Iterable<FleetDriver>, now: number): Record<DisplayState, number> {
  const counts = { available: 0, offered: 0, busy: 0, stale: 0, offline: 0 };
  for (const d of drivers) counts[displayState(d, now)]++;
  return counts;
}

/** Sort for the side panel: actionable first, then by name. */
export function sortDrivers(drivers: Iterable<FleetDriver>, now: number): FleetDriver[] {
  const rank = (d: FleetDriver) => DISPLAY_STATES.indexOf(displayState(d, now));
  return [...drivers].sort((a, b) => rank(a) - rank(b) || (a.name ?? "").localeCompare(b.name ?? ""));
}

/** Columns a Realtime UPDATE on `drivers` carries (the raw table row). */
export type DriverRow = Pick<FleetDriver,
  "id" | "status" | "lat" | "lng" | "heading" | "location_updated_at" | "vehicle_id">;

/**
 * Merge a Realtime driver row into the fleet. Names and vehicles are not in the
 * row, so they are kept; `needsRefetch` is set when we can't fill them in
 * (a new driver, or a vehicle change).
 */
export function mergeDriverRow(
  fleet: ReadonlyMap<string, FleetDriver>, row: DriverRow,
): { fleet: Map<string, FleetDriver>; needsRefetch: boolean } {
  const next = new Map(fleet);
  const prev = fleet.get(row.id);
  const merged: FleetDriver = {
    name: null, phone: null, plate: null, vehicle: null, vehicle_type: null,
    ...prev,
    id: row.id, status: row.status, lat: row.lat, lng: row.lng, heading: row.heading,
    location_updated_at: row.location_updated_at, vehicle_id: row.vehicle_id,
  };
  next.set(row.id, merged);
  return { fleet: next, needsRefetch: !prev || prev.vehicle_id !== row.vehicle_id };
}

/** Should this booking have a pin on the map right now? */
export function isMapBooking(b: Pick<MapBooking, "status" | "pickup_time">, now: number): boolean {
  if (isActive(b.status)) return true;
  if (!isAwaitingDriver(b.status)) return false;
  return !b.pickup_time || Date.parse(b.pickup_time) - now <= PREBOOK_VISIBLE_MS;
}

export function applyBookingChange(
  bookings: ReadonlyMap<string, MapBooking>, row: MapBooking | null, removedId: string | null, now: number,
): Map<string, MapBooking> {
  const next = new Map(bookings);
  if (removedId) next.delete(removedId);
  if (row) {
    if (isMapBooking(row, now)) next.set(row.id, row);
    else next.delete(row.id);
  }
  return next;
}

/** Waiting for a driver, oldest first; unallocated ones first of all. */
export function awaitingBookings(bookings: Iterable<MapBooking>): MapBooking[] {
  return [...bookings]
    .filter((b) => isAwaitingDriver(b.status))
    .sort((a, b) => Number(b.status === "unallocated") - Number(a.status === "unallocated") || a.number - b.number);
}
