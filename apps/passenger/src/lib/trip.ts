import { approximateRoute, type BookingStatus, type LatLng } from "@cabdesk/shared";

/** A place the passenger picked: what we show, and where the car should go. */
export type Place = { address: string } & LatLng;
export type SavedPlace = Place & { label: string };

export const ACTIVE_STATUSES: readonly BookingStatus[] =
  ["pending", "offered", "unallocated", "accepted", "driver_arrived", "on_trip"];
export const isActive = (s: BookingStatus) => ACTIVE_STATUSES.includes(s);
export const canCancel = (s: BookingStatus) =>
  (["pending", "offered", "unallocated", "accepted", "driver_arrived"] as BookingStatus[]).includes(s);

/** What the passenger sees for each booking status. */
export function tripHeadline(status: BookingStatus, prebooked: boolean): { title: string; detail: string } {
  switch (status) {
    case "pending":
    case "offered":
      return prebooked
        ? { title: "Booked", detail: "We'll find you a driver before your pickup time." }
        : { title: "Finding you a driver", detail: "This usually takes a minute or two." };
    case "unallocated":
      return { title: "Still looking for a driver", detail: "Our team has been told and is finding you a car." };
    case "accepted":
      return { title: "Your driver is on the way", detail: "" };
    case "driver_arrived":
      return { title: "Your driver is here", detail: "Look out for the car below." };
    case "on_trip":
      return { title: "On your way", detail: "Enjoy the ride." };
    case "completed":
      return { title: "You've arrived", detail: "Thanks for riding with us." };
    case "cancelled":
      return { title: "Cancelled", detail: "" };
    case "no_show":
      return { title: "Your driver couldn't find you", detail: "The booking was closed. Book again if you still need a car." };
  }
}

/** Rough minutes for the car to reach the pickup (same assumptions as the fare estimate). */
export function etaMinutes(car: LatLng | null, pickup: LatLng): number | null {
  if (!car) return null;
  return Math.max(1, Math.round(approximateRoute([car, pickup]).durationMin));
}

export type TimeSlot = { at: Date; day: string; time: string };

/**
 * Pickup times for "Later": every 15 minutes from at least 30 minutes ahead,
 * for the next `days` days, grouped by day label (Today, Tomorrow, then the weekday).
 */
export function timeSlots(now: Date, days = 3, stepMin = 15, leadMin = 30): TimeSlot[] {
  const step = stepMin * 60_000;
  const first = Math.ceil((now.getTime() + leadMin * 60_000) / step) * step;
  const end = startOfDay(now).getTime() + days * 86_400_000;
  const out: TimeSlot[] = [];
  for (let t = first; t < end; t += step) {
    const at = new Date(t);
    out.push({ at, day: dayLabel(at, now), time: at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) });
  }
  return out;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export function dayLabel(at: Date, now: Date): string {
  const diff = Math.round((startOfDay(at).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
}

export function whenLabel(pickupTime: string | null, now: Date): string {
  if (!pickupTime) return "Now";
  const at = new Date(pickupTime);
  return `${dayLabel(at, now)}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

export type BookingDraft = {
  pickup: Place | null;
  dropoff: Place | null;
  stops: Place[];
  vehicleType: string;
  pickupTime: Date | null;
  notes: string;
};

export const emptyDraft = (): BookingDraft =>
  ({ pickup: null, dropoff: null, stops: [], vehicleType: "saloon", pickupTime: null, notes: "" });

type PastBooking = {
  pickup_address: string; pickup_lat: number; pickup_lng: number;
  dropoff_address: string | null; dropoff_lat: number | null; dropoff_lng: number | null;
  stops: { address: string; lat: number; lng: number }[] | null; vehicle_type: string; notes: string | null;
};

/** "Book again": same places and car, leaving now. `reverse` swaps pickup and drop-off for the trip home. */
export function rebookDraft(b: PastBooking, reverse = false): BookingDraft {
  const pickup: Place = { address: b.pickup_address, lat: b.pickup_lat, lng: b.pickup_lng };
  const dropoff: Place | null = b.dropoff_address != null && b.dropoff_lat != null && b.dropoff_lng != null
    ? { address: b.dropoff_address, lat: b.dropoff_lat, lng: b.dropoff_lng } : null;
  const stops = (b.stops ?? []).map((s) => ({ address: s.address, lat: s.lat, lng: s.lng }));
  return reverse && dropoff
    ? { ...emptyDraft(), pickup: dropoff, dropoff: pickup, stops: [...stops].reverse(), vehicleType: b.vehicle_type }
    : { ...emptyDraft(), pickup, dropoff, stops, vehicleType: b.vehicle_type, notes: b.notes ?? "" };
}

/** Add or replace a saved place by label (Home, Work...), at most 10. */
export function upsertSavedPlace(list: SavedPlace[], place: SavedPlace): SavedPlace[] {
  const rest = list.filter((p) => p.label.toLowerCase() !== place.label.toLowerCase());
  return [place, ...rest].slice(0, 10);
}

/** Parse saved_places from the database, dropping anything malformed. */
export function parseSavedPlaces(raw: unknown): SavedPlace[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is SavedPlace =>
    !!p && typeof p.label === "string" && typeof p.address === "string" &&
    typeof p.lat === "number" && typeof p.lng === "number");
}

export const VEHICLE_LABELS: Record<string, { name: string; seats: string }> = {
  saloon: { name: "Saloon", seats: "Up to 4" },
  mpv: { name: "MPV", seats: "Up to 6, more luggage" },
  executive: { name: "Executive", seats: "Up to 4, premium car" },
};
