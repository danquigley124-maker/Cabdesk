// Mirrors supabase/migrations. Regenerate the full Database type with
// `supabase gen types typescript --local > packages/shared/src/database.ts`
// once a local Supabase stack is running; these hand-written types cover the core.

export const USER_ROLES = ["passenger", "driver", "dispatcher", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const DRIVER_STATUSES = ["offline", "available", "offered", "busy"] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

export const BOOKING_STATUSES = [
  "pending", "offered", "accepted", "driver_arrived", "on_trip", "completed",
  "cancelled", "no_show", "unallocated",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_SOURCES = ["app", "phone", "web", "dispatcher"] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const PAYMENT_METHODS = ["card", "cash", "account"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const OFFER_STATUSES = ["pending", "accepted", "declined", "expired"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** PostGIS points come back from PostgREST as GeoJSON. */
export interface GeoPoint { type: "Point"; coordinates: [lng: number, lat: number] }
export interface LatLng { lat: number; lng: number }
export interface Stop { address: string; lat: number; lng: number }

export interface OperatorSettings {
  auto_dispatch: boolean;
  dispatch_radius_m: number;
  offer_timeout_s: number;
  max_offer_attempts: number;
  unallocated_after_s: number;
  prebook_release_min: number;
  cancel_grace_s: number;
  cancel_fee: number;
  location_retention_days: number;
}

export interface Operator {
  id: string; name: string; currency: string; timezone: string;
  licence_number: string | null; settings: OperatorSettings; created_at: string;
}

export interface Profile {
  id: string; operator_id: string | null; role: UserRole; name: string | null;
  phone: string | null; email: string | null; push_token: string | null;
}

export interface Driver {
  id: string; operator_id: string; status: DriverStatus; vehicle_id: string | null;
  rating: number | null; current_location: GeoPoint | null; heading: number | null;
  location_updated_at: string | null; last_job_completed_at: string | null;
}

export interface Vehicle {
  id: string; operator_id: string; plate: string; make: string | null; model: string | null;
  colour: string | null; seats: number; vehicle_type: string; active: boolean;
}

export interface Booking {
  id: string; operator_id: string; number: number; passenger_id: string | null;
  passenger_name: string | null; passenger_phone: string | null;
  pickup_address: string; pickup_point: GeoPoint;
  dropoff_address: string | null; dropoff_point: GeoPoint | null; stops: Stop[];
  pickup_time: string | null; vehicle_type: string; notes: string | null;
  source: BookingSource; fare_estimate: number | null; fare_final: number | null;
  payment_method: PaymentMethod; status: BookingStatus; driver_id: string | null;
  offer_attempts: number; queued_at: string; cancel_reason: string | null; created_at: string; updated_at: string;
}

export interface BookingEvent {
  id: number; booking_id: string; type: string; actor_id: string | null;
  payload: Record<string, unknown>; created_at: string;
}

export interface Offer {
  id: string; booking_id: string; driver_id: string; status: OfferStatus;
  expires_at: string; responded_at: string | null; created_at: string;
}

export interface Tariff {
  id: string; operator_id: string; name: string; vehicle_type: string;
  base: number; per_km: number; per_minute: number; minimum: number;
  waiting_per_minute: number; surcharges: unknown[]; active: boolean;
}

/** PostGIS accepts EWKT on insert. */
export const toEwkt = ({ lat, lng }: LatLng): string => `SRID=4326;POINT(${lng} ${lat})`;
export const fromGeoPoint = (p: GeoPoint): LatLng => ({ lng: p.coordinates[0], lat: p.coordinates[1] });
