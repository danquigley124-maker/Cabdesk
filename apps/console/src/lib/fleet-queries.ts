import type { SupabaseClient } from "@supabase/supabase-js";
import type { FleetDriver, MapBooking } from "./fleet";
import { isMapBooking } from "./fleet";

type DriverQueryRow = Omit<FleetDriver, "name" | "phone" | "plate" | "vehicle" | "vehicle_type"> & {
  profiles: { name: string | null; phone: string | null } | null;
  vehicles: { plate: string; make: string | null; model: string | null; colour: string | null; vehicle_type: string } | null;
};

export const DRIVER_COLUMNS =
  "id, status, lat, lng, heading, location_updated_at, vehicle_id, " +
  "profiles(name, phone), vehicles(plate, make, model, colour, vehicle_type)";

export const BOOKING_COLUMNS =
  "id, number, status, pickup_address, pickup_lat, pickup_lng, pickup_time, passenger_name, driver_id";

export function toFleetDriver(r: DriverQueryRow): FleetDriver {
  const v = r.vehicles;
  return {
    id: r.id, status: r.status, lat: r.lat, lng: r.lng, heading: r.heading,
    location_updated_at: r.location_updated_at, vehicle_id: r.vehicle_id,
    name: r.profiles?.name ?? null, phone: r.profiles?.phone ?? null,
    plate: v?.plate ?? null,
    vehicle: v ? [v.colour, v.make, v.model].filter(Boolean).join(" ") : null,
    vehicle_type: v?.vehicle_type ?? null,
  };
}

/** Everything the live map needs. RLS limits it to the signed-in dispatcher's operator. */
export async function fetchFleet(db: SupabaseClient, operatorId: string) {
  const [drivers, bookings] = await Promise.all([
    db.from("drivers").select(DRIVER_COLUMNS).eq("operator_id", operatorId).returns<DriverQueryRow[]>(),
    db.from("bookings").select(BOOKING_COLUMNS).eq("operator_id", operatorId)
      .in("status", ["pending", "offered", "unallocated", "accepted", "driver_arrived", "on_trip"])
      .returns<MapBooking[]>(),
  ]);
  if (drivers.error) throw new Error(drivers.error.message);
  if (bookings.error) throw new Error(bookings.error.message);
  const now = Date.now();
  return {
    drivers: (drivers.data ?? []).map(toFleetDriver),
    bookings: (bookings.data ?? []).filter((b) => isMapBooking(b, now)),
    /** When this snapshot was taken; the map's clock starts here so server and browser render alike. */
    fetchedAt: now,
  };
}
