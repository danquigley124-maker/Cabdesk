"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  normalisePhone, validateBookingInput,
  type BookingInput, type BookingInputErrors, type Stop,
} from "@cabdesk/shared";
import { requireStaff } from "@/lib/auth";
import { activeTariffs } from "@/lib/bookings";
import { createClient } from "@/lib/supabase/server";

export type ActionResult = { error: string | null; ok?: boolean };
export type CreateBookingState = { errors: BookingInputErrors; formError: string | null };

const ewkt = (p: { lat: number; lng: number }) => `SRID=4326;POINT(${p.lng} ${p.lat})`;

/** Friendlier text for the errors the database raises. */
function dbMessage(message: string): string {
  if (/invalid booking transition/.test(message)) return "That change isn't possible from the booking's current status. Refresh and try again.";
  if (/cannot be changed/.test(message)) return "The route can't be changed once the trip has started or ended.";
  if (/driver not found or offline/.test(message)) return "That driver has just gone offline or is no longer available.";
  if (/row-level security|permission denied/i.test(message)) return "You don't have permission to do that.";
  return message;
}

export async function createBooking(_prev: CreateBookingState, form: FormData): Promise<CreateBookingState> {
  const { operator, profile } = await requireStaff();
  let input: BookingInput;
  try {
    input = JSON.parse(String(form.get("booking")));
  } catch {
    return { errors: {}, formError: "The form could not be read. Reload and try again." };
  }

  const tariffs = await activeTariffs(operator.id);
  const vehicleTypes = [...new Set(tariffs.map((t) => t.vehicle_type))];
  const errors = validateBookingInput(input, { now: Date.now(), requirePhone: true, vehicleTypes });
  if (Object.keys(errors).length) return { errors, formError: "Check the highlighted fields." };

  const pickup = input.pickup!;
  const phone = normalisePhone(input.passengerPhone)!;
  const stops: Stop[] = input.stops.map(({ address, lat, lng }) => ({ address, lat, lng }));

  const db = await createClient();
  // Price it the way the form showed: tariff plus surcharges at the pickup time.
  let fareEstimate: number | null = null;
  if (input.dropoff) {
    const { data: quotes, error: quoteError } = await db.rpc("quote_fares", {
      p_points: [pickup, ...stops, input.dropoff].map(({ lat, lng }) => ({ lat, lng })),
      p_pickup_time: input.pickupTime,
    });
    if (quoteError) return { errors: {}, formError: dbMessage(quoteError.message) };
    const q = (quotes as { vehicle_type: string; fare: number }[]).find((r) => r.vehicle_type === input.vehicleType);
    fareEstimate = q ? Number(q.fare) : null;
  }

  // Link to the passenger's account if this number belongs to one.
  const { data: passenger } = await db.from("profiles").select("id")
    .eq("operator_id", operator.id).eq("role", "passenger").eq("phone", phone).maybeSingle();

  const { data, error } = await db.from("bookings").insert({
    operator_id: operator.id,
    passenger_id: passenger?.id ?? null,
    passenger_name: input.passengerName.trim(),
    passenger_phone: phone,
    pickup_address: pickup.address,
    pickup_point: ewkt(pickup),
    dropoff_address: input.dropoff?.address ?? null,
    dropoff_point: input.dropoff ? ewkt(input.dropoff) : null,
    stops,
    pickup_time: input.pickupTime,
    vehicle_type: input.vehicleType,
    notes: input.notes.trim() || null,
    source: "phone",
    payment_method: input.paymentMethod,
    fare_estimate: fareEstimate,
    created_by: profile.id,
  }).select("id").single();

  if (error) return { errors: {}, formError: dbMessage(error.message) };
  revalidatePath("/jobs");
  redirect(`/jobs/${data.id}`);
}

async function run(id: string, op: (db: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{ error: { message: string } | null; count?: number | null }>): Promise<ActionResult> {
  await requireStaff();
  const db = await createClient();
  const { error, count } = await op(db);
  if (error) return { error: dbMessage(error.message) };
  if (count === 0) return { error: "Booking not found, or it changed in the meantime. Refresh and try again." };
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/jobs");
  return { error: null, ok: true };
}

export async function assignDriver(bookingId: string, driverId: string): Promise<ActionResult> {
  if (!driverId) return { error: "Choose a driver." };
  return run(bookingId, (db) => db.rpc("dispatcher_assign_driver", { p_booking: bookingId, p_driver: driverId }));
}

export async function returnToQueue(bookingId: string): Promise<ActionResult> {
  return run(bookingId, (db) => db.from("bookings").update({ status: "pending" }, { count: "exact" })
    .eq("id", bookingId).in("status", ["accepted", "driver_arrived", "unallocated"]));
}

export async function cancelBooking(bookingId: string, reason: string): Promise<ActionResult> {
  const why = reason.trim();
  if (!why) return { error: "Give a reason for cancelling." };
  return run(bookingId, (db) => db.from("bookings").update({ status: "cancelled", cancel_reason: why.slice(0, 300) }, { count: "exact" })
    .eq("id", bookingId).in("status", ["pending", "offered", "unallocated", "accepted", "driver_arrived"]));
}

export async function markNoShow(bookingId: string): Promise<ActionResult> {
  return run(bookingId, (db) => db.from("bookings").update({ status: "no_show" }, { count: "exact" })
    .eq("id", bookingId).eq("status", "driver_arrived"));
}

export type BookingEdit = {
  passengerName: string; passengerPhone: string; notes: string;
  pickupTime: string | null; fareEstimate: string;
};

export async function updateBookingDetails(bookingId: string, edit: BookingEdit): Promise<ActionResult> {
  const phone = edit.passengerPhone.trim() ? normalisePhone(edit.passengerPhone) : null;
  if (edit.passengerPhone.trim() && !phone) return { error: "That phone number doesn't look right." };
  if (edit.pickupTime && Number.isNaN(Date.parse(edit.pickupTime))) return { error: "Enter a valid pickup time." };
  const fare = edit.fareEstimate.trim() === "" ? null : Number(edit.fareEstimate);
  if (fare != null && (!Number.isFinite(fare) || fare < 0 || fare > 10_000)) return { error: "Enter a valid fare." };
  return run(bookingId, (db) => db.from("bookings").update({
    passenger_name: edit.passengerName.trim() || null,
    passenger_phone: phone,
    notes: edit.notes.trim() || null,
    pickup_time: edit.pickupTime,
    fare_estimate: fare,
  }, { count: "exact" }).eq("id", bookingId).in("status", ["pending", "offered", "unallocated", "accepted", "driver_arrived"]));
}

export async function setFinalFare(bookingId: string, amount: string): Promise<ActionResult> {
  const fare = Number(amount);
  if (!amount.trim() || !Number.isFinite(fare) || fare < 0 || fare > 10_000) return { error: "Enter a valid fare." };
  return run(bookingId, (db) => db.from("bookings").update({ fare_final: fare }, { count: "exact" })
    .eq("id", bookingId).eq("status", "completed"));
}

export async function decideFareAdjustment(bookingId: string, adjustmentId: string, approve: boolean, note: string): Promise<ActionResult> {
  return run(bookingId, (db) => db.rpc("dispatcher_decide_fare_adjustment", {
    p_adjustment: adjustmentId, p_approve: approve, p_note: note.trim().slice(0, 300) || null,
  }));
}
