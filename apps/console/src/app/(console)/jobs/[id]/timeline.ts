import { BOOKING_STATUS_LABELS, type BookingStatus } from "@cabdesk/shared";
import type { EventRow } from "@/lib/bookings";

const FIELD_LABELS: Record<string, string> = {
  passenger_name: "passenger name", passenger_phone: "phone", pickup_address: "pickup", dropoff_address: "drop-off",
  stops: "stops", pickup_time: "pickup time", vehicle_type: "vehicle", payment_method: "payment",
  fare_estimate: "fare estimate", notes: "notes",
};
const SOURCE_LABELS: Record<string, string> = { app: "the app", phone: "phone", web: "the website", dispatcher: "the console" };

const money = (x: unknown) => (x == null ? "none" : Number(x).toFixed(2));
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
    case "offer_sent":
      return `Offered to ${driverName(p.driver_id)}${Number(p.attempt) > 1 ? ` (attempt ${String(p.attempt)})` : ""}`;
    case "offer_declined":
      return `${driverName(p.driver_id)} declined`;
    case "offer_expired":
      return `Offer to ${driverName(p.driver_id)} lapsed`;
    case "dispatch_alert":
      return p.reason === "max_offers"
        ? "Auto dispatch gave up: no driver accepted"
        : "Auto dispatch gave up: no driver found in time";
    case "fare_adjustment_requested":
      return `Driver asked to change the fare to ${money(p.to)} (was ${money(p.from)}) · “${String(p.reason)}”`;
    case "fare_adjustment_approved":
      return `Fare change to ${money(p.fare)} approved${p.note ? ` · “${String(p.note)}”` : ""}`;
    case "fare_adjustment_rejected":
      return `Fare change to ${money(p.fare)} turned down${p.note ? ` · “${String(p.note)}”` : ""}`;
    case "rated":
      return `Passenger rated the trip ${String(p.rating)}/5`;
    default:
      return e.type.replace(/_/g, " ");
  }
}
