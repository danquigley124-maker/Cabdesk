import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PricingContext } from "./pricing";
import type { BookingStatus, DriverStatus, LatLng, OfferStatus } from "./types";

/** Create a client with the anon key. Never pass the service role key from an app. */
export const createCabDeskClient = (url: string, anonKey: string, options?: Parameters<typeof createClient>[2]) =>
  createClient(url, anonKey, options);

const unwrap = <T>({ data, error }: { data: T | null; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data as T;
};

/** Thin typed wrappers over the RPCs in the functions migration. */
export const rpc = (db: SupabaseClient) => ({
  driverSetStatus: async (status: Extract<DriverStatus, "offline" | "available">) =>
    unwrap<DriverStatus>(await db.rpc("driver_set_status", { p_status: status })),

  driverSetVehicle: async (vehicleId: string | null) =>
    unwrap(await db.rpc("driver_set_vehicle", { p_vehicle: vehicleId })),

  driverUpdateLocation: async (p: LatLng & { heading?: number; speed?: number; recordedAt?: Date }) =>
    unwrap(await db.rpc("driver_update_location", {
      p_lat: p.lat, p_lng: p.lng, p_heading: p.heading ?? null, p_speed: p.speed ?? null,
      p_recorded_at: (p.recordedAt ?? new Date()).toISOString(),
    })),

  respondToOffer: async (offerId: string, accept: boolean) =>
    unwrap<OfferStatus>(await db.rpc("respond_to_offer", { p_offer: offerId, p_accept: accept })),

  driverAdvanceBooking: async (
    bookingId: string, status: Extract<BookingStatus, "driver_arrived" | "on_trip" | "completed" | "no_show">,
    /** When the driver tapped; the offline queue may send it later. The server works out the fare. */
    at?: Date,
  ) => unwrap<BookingStatus>(await db.rpc("driver_advance_booking", {
    p_booking: bookingId, p_status: status, p_at: at?.toISOString() ?? null,
  })),

  driverTripPricing: async (bookingId: string) =>
    unwrap<PricingContext | null>(await db.rpc("driver_trip_pricing", { p_booking: bookingId })),

  driverRequestFareAdjustment: async (bookingId: string, fare: number, reason: string) =>
    unwrap<string>(await db.rpc("driver_request_fare_adjustment", { p_booking: bookingId, p_fare: fare, p_reason: reason })),

  dispatcherDecideFareAdjustment: async (adjustmentId: string, approve: boolean, note?: string) =>
    unwrap(await db.rpc("dispatcher_decide_fare_adjustment", { p_adjustment: adjustmentId, p_approve: approve, p_note: note ?? null })),

  driverReleaseBooking: async (bookingId: string, reason: string) =>
    unwrap(await db.rpc("driver_release_booking", { p_booking: bookingId, p_reason: reason })),

  passengerCancelBooking: async (bookingId: string, reason?: string) =>
    unwrap(await db.rpc("passenger_cancel_booking", { p_booking: bookingId, p_reason: reason ?? null })),

  dispatcherAssignDriver: async (bookingId: string, driverId: string) =>
    unwrap(await db.rpc("dispatcher_assign_driver", { p_booking: bookingId, p_driver: driverId })),
});
