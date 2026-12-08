import { BOOKING_STATUS_LABELS, type BookingStatus } from "@cabdesk/shared";
import type { EventRow } from "@/lib/bookings";

const FIELD_LABELS: Record<string, string> = {
  passenger_name: "passenger name", passenger_phone: "phone", pickup_address: "pickup", dropoff_address: "drop-off",
  stops: "stops", pickup_time: "pickup time", vehicle_type: "vehicle", payment_method: "payment",
  fare_estimate: "fare estimate", notes: "notes",
};
const SOURCE_LABELS: Record<string, string> = { app: "the app", phone: "phone", web: "the website", dispatcher: "the console" };

const status = (s: unknown) => BOOKING_STATUS_LABELS[s as BookingStatus] ?? String(s);

/** One readable line per audit event. */
export function describeEvent(e: EventRow, driverName: (id: unknown) => string): string {
  const p = e.payload as Record<string, unknown>;
  switch (e.type) {
    case "created":
      return `Booked by ${SOURCE_LABELS[String(p.source)] ?? String(p.source)}`;
    case "status_changed":
      return `${status(p.from)} → ${status(p.to)}${p.reason ? ` · “${String(p.reason)}”` : ""}`;
    case "driver_assigned":
      return `Assigned to ${driverName(p.to)}`;
    case "driver_unassigned":
      return `${driverName(p.from)} taken off the job`;
    case "fare_changed":
      return `Final fare set to ${p.to ?? "none"}${p.from != null ? ` (was ${p.from})` : ""}`;
    case "details_changed":
      return `Changed ${Object.keys(p).map((k) => FIELD_LABELS[k] ?? k).join(", ")}`;
    default:
      return e.type.replace(/_/g, " ");
  }
}
