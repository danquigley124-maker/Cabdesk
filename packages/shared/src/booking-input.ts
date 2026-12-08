import { isValidLatLng } from "./geo";
import { PAYMENT_METHODS, type LatLng, type PaymentMethod, type Stop } from "./types";

export type Place = { address: string } & LatLng;

/** What a dispatcher (or passenger) enters to make a booking. */
export type BookingInput = {
  passengerName: string;
  passengerPhone: string;
  pickup: Place | null;
  dropoff: Place | null;
  stops: Stop[];
  /** ISO time, or null for ASAP. */
  pickupTime: string | null;
  vehicleType: string;
  paymentMethod: PaymentMethod;
  notes: string;
};

export type BookingInputErrors = Partial<Record<keyof BookingInput, string>>;

/** Lenient E.164-ish check: optional +, 7–15 digits, spaces/dashes/brackets allowed. */
export const normalisePhone = (raw: string): string | null => {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[\s\-()]/g, "");
  return /^\+?\d{7,15}$/.test(digits) ? digits : null;
};

const MAX_ADVANCE_DAYS = 90;

export function validateBookingInput(
  input: BookingInput, opts: { now: number; requirePhone: boolean; vehicleTypes: readonly string[] },
): BookingInputErrors {
  const e: BookingInputErrors = {};
  if (opts.requirePhone && !input.passengerName.trim()) e.passengerName = "Enter the passenger's name.";
  if (opts.requirePhone && !normalisePhone(input.passengerPhone)) {
    e.passengerPhone = "Enter a valid phone number, e.g. +44 7700 900123.";
  } else if (!opts.requirePhone && input.passengerPhone && !normalisePhone(input.passengerPhone)) {
    e.passengerPhone = "That phone number doesn't look right.";
  }
  if (!input.pickup?.address.trim() || !isValidLatLng(input.pickup)) e.pickup = "Choose a pickup address from the list.";
  if (input.dropoff && (!input.dropoff.address.trim() || !isValidLatLng(input.dropoff))) {
    e.dropoff = "Choose a drop-off address from the list, or leave it empty.";
  }
  if (input.stops.some((s) => !s.address.trim() || !isValidLatLng(s))) e.stops = "Every stop needs an address from the list.";
  if (input.pickupTime) {
    const t = Date.parse(input.pickupTime);
    if (Number.isNaN(t)) e.pickupTime = "Enter a valid pickup time.";
    else if (t < opts.now - 5 * 60_000) e.pickupTime = "Pickup time is in the past.";
    else if (t > opts.now + MAX_ADVANCE_DAYS * 86_400_000) e.pickupTime = `Book at most ${MAX_ADVANCE_DAYS} days ahead.`;
  }
  if (!opts.vehicleTypes.includes(input.vehicleType)) e.vehicleType = "Choose a vehicle type.";
  if (!PAYMENT_METHODS.includes(input.paymentMethod)) e.paymentMethod = "Choose a payment method.";
  if (input.notes.length > 500) e.notes = "Keep notes under 500 characters.";
  return e;
}
