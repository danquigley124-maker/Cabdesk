import "server-only";
import type { Booking, BookingEvent, BookingStatus, Tariff } from "@cabdesk/shared";
import { createClient } from "@/lib/supabase/server";

export const JOB_TABS = ["waiting", "prebooked", "active", "done"] as const;
export type JobTab = (typeof JOB_TABS)[number];
export const JOB_TAB_LABELS: Record<JobTab, string> = {
  waiting: "Waiting", prebooked: "Pre-booked", active: "Active", done: "Finished",
};

const AWAITING: BookingStatus[] = ["pending", "offered", "unallocated"];
const ACTIVE: BookingStatus[] = ["accepted", "driver_arrived", "on_trip"];
const DONE: BookingStatus[] = ["completed", "cancelled", "no_show"];

export type BookingRow = Booking & {
  pickup_lat: number; pickup_lng: number; dropoff_lat: number | null; dropoff_lng: number | null;
  driver: { id: string; profiles: { name: string | null } | null; vehicles: { plate: string } | null } | null;
};

const LIST_COLUMNS =
  "id, number, status, passenger_name, passenger_phone, pickup_address, dropoff_address, pickup_time, " +
  "vehicle_type, payment_method, fare_estimate, fare_final, source, created_at, driver_id, offer_attempts, " +
  "driver:drivers(id, profiles(name), vehicles(plate))";

/** Strip characters that have meaning in PostgREST filter syntax. */
const cleanSearch = (q: string) => q.replace(/[,()*%\\:"']/g, " ").trim().slice(0, 80);

export async function listBookings(operatorId: string, tab: JobTab, q: string, releaseMin: number) {
  const db = await createClient();
  const releaseAt = new Date(Date.now() + releaseMin * 60_000).toISOString();
  let query = db.from("bookings").select(LIST_COLUMNS).eq("operator_id", operatorId);

  switch (tab) {
    case "waiting":
      query = query.in("status", AWAITING).or(`pickup_time.is.null,pickup_time.lte.${releaseAt}`)
        // Enums sort in declaration order, where unallocated is last: descending puts it first.
        .order("status", { ascending: false })
        .order("number");
      break;
    case "prebooked":
      query = query.in("status", AWAITING).gt("pickup_time", releaseAt).order("pickup_time");
      break;
    case "active":
      query = query.in("status", ACTIVE).order("number");
      break;
    case "done":
      query = query.in("status", DONE).gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
        .order("number", { ascending: false });
      break;
  }

  const term = cleanSearch(q);
  if (term) {
    query = /^\d+$/.test(term)
      ? query.or(`number.eq.${term},passenger_phone.ilike.*${term}*`)
      : query.or(`passenger_name.ilike.*${term}*,passenger_phone.ilike.*${term}*,pickup_address.ilike.*${term}*,dropoff_address.ilike.*${term}*`);
  }

  const { data, error } = await query.limit(200).returns<BookingRow[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Counts for the tab badges. */
export async function tabCounts(operatorId: string, releaseMin: number): Promise<Record<JobTab, number>> {
  const db = await createClient();
  const releaseAt = new Date(Date.now() + releaseMin * 60_000).toISOString();
  const count = async (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const { count } = await build(base());
    return count ?? 0;
  };
  function base() {
    return db.from("bookings").select("id", { count: "exact", head: true }).eq("operator_id", operatorId);
  }
  const [waiting, prebooked, active] = await Promise.all([
    count((q) => q.in("status", AWAITING).or(`pickup_time.is.null,pickup_time.lte.${releaseAt}`)),
    count((q) => q.in("status", AWAITING).gt("pickup_time", releaseAt)),
    count((q) => q.in("status", ACTIVE)),
  ]);
  return { waiting, prebooked, active, done: 0 };
}

export type EventRow = BookingEvent & { actor: { name: string | null; role: string } | null };

export async function getBooking(operatorId: string, id: string) {
  const db = await createClient();
  const [booking, events] = await Promise.all([
    db.from("bookings")
      .select("*, driver:drivers(id, status, profiles(name, phone), vehicles(plate, make, model, colour))")
      .eq("operator_id", operatorId).eq("id", id).maybeSingle(),
    db.from("booking_events").select("*, actor:profiles(name, role)").eq("booking_id", id).order("id")
      .returns<EventRow[]>(),
  ]);
  if (booking.error) throw new Error(booking.error.message);
  return booking.data ? { booking: booking.data as BookingRow & {
    driver: { id: string; status: string; profiles: { name: string | null; phone: string | null } | null;
      vehicles: { plate: string; make: string | null; model: string | null; colour: string | null } | null } | null;
  }, events: events.data ?? [] } : null;
}

export type AssignableDriver = {
  id: string; name: string | null; plate: string | null; vehicle_type: string | null;
  lat: number | null; lng: number | null; location_updated_at: string | null;
};

/** Drivers a dispatcher can hand a job to right now. */
export async function assignableDrivers(operatorId: string): Promise<AssignableDriver[]> {
  const db = await createClient();
  const { data, error } = await db.from("drivers")
    .select("id, lat, lng, location_updated_at, profiles(name), vehicles(plate, vehicle_type)")
    .eq("operator_id", operatorId).eq("status", "available")
    .returns<{ id: string; lat: number | null; lng: number | null; location_updated_at: string | null;
      profiles: { name: string | null } | null; vehicles: { plate: string; vehicle_type: string } | null }[]>();
  if (error) throw new Error(error.message);
  return (data ?? []).map((d) => ({
    id: d.id, name: d.profiles?.name ?? null, plate: d.vehicles?.plate ?? null,
    vehicle_type: d.vehicles?.vehicle_type ?? null, lat: d.lat, lng: d.lng, location_updated_at: d.location_updated_at,
  }));
}

/** Names for driver ids that appear in the audit trail. */
export async function driverNames(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const db = await createClient();
  const { data } = await db.from("profiles").select("id, name").in("id", ids);
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.name ?? "Driver"]));
}

export async function activeTariffs(operatorId: string): Promise<Tariff[]> {
  const db = await createClient();
  const { data, error } = await db.from("tariffs").select("*").eq("operator_id", operatorId).eq("active", true)
    .order("name").returns<Tariff[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export type FareAdjustment = {
  id: string; booking_id: string; current_fare: number | null; requested_fare: number; reason: string;
  status: "pending" | "approved" | "rejected"; decision_note: string | null; created_at: string; decided_at: string | null;
  requester: { name: string | null } | null;
  booking?: { number: number } | null;
};

/** Drivers' requests to change a final fare: for one booking, or everything still waiting. */
export async function fareAdjustments(operatorId: string, opts: { bookingId?: string; pendingOnly?: boolean }) {
  const db = await createClient();
  let q = db.from("fare_adjustments")
    .select("id, booking_id, current_fare, requested_fare, reason, status, decision_note, created_at, decided_at, requester:profiles!fare_adjustments_requested_by_fkey(name), booking:bookings(number)")
    .eq("operator_id", operatorId).order("created_at", { ascending: false }).limit(50);
  if (opts.bookingId) q = q.eq("booking_id", opts.bookingId);
  if (opts.pendingOnly) q = q.eq("status", "pending");
  const { data, error } = await q.returns<FareAdjustment[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}
