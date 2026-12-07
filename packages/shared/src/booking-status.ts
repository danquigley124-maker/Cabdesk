import type { BookingStatus } from "./types";

/**
 * Same rules as public.booking_transition_allowed() in
 * supabase/migrations/20261207000002_functions.sql. The database is the
 * authority; this copy lets the UIs show only the actions that will succeed.
 */
export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  pending: ["offered", "accepted", "cancelled", "unallocated"],
  offered: ["pending", "accepted", "cancelled", "unallocated"],
  unallocated: ["pending", "offered", "accepted", "cancelled"],
  accepted: ["driver_arrived", "pending", "cancelled"],
  driver_arrived: ["on_trip", "no_show", "pending", "cancelled"],
  on_trip: ["completed"],
  completed: [],
  cancelled: [],
  no_show: [],
};

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  BOOKING_TRANSITIONS[from].includes(to);

export const isTerminal = (s: BookingStatus): boolean => BOOKING_TRANSITIONS[s].length === 0;

/** A driver is attached and the trip is not over. */
export const isActive = (s: BookingStatus): boolean =>
  s === "accepted" || s === "driver_arrived" || s === "on_trip";

/** Waiting for a driver (job board "pending" column). */
export const isAwaitingDriver = (s: BookingStatus): boolean =>
  s === "pending" || s === "offered" || s === "unallocated";

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  pending: "Pending",
  offered: "Offered",
  accepted: "Accepted",
  driver_arrived: "Driver arrived",
  on_trip: "On trip",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No show",
  unallocated: "Unallocated",
};

/** The driver app's single "next step" button for a job. */
export const NEXT_DRIVER_STEP: Partial<Record<BookingStatus, { to: BookingStatus; label: string }>> = {
  accepted: { to: "driver_arrived", label: "Arrived" },
  driver_arrived: { to: "on_trip", label: "Start trip" },
  on_trip: { to: "completed", label: "Complete" },
};
