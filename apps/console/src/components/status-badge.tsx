import { BOOKING_STATUS_LABELS, type BookingStatus } from "@cabdesk/shared";

const STYLES: Record<BookingStatus, string> = {
  pending: "bg-slate-100 text-slate-700",
  offered: "bg-amber-50 text-amber-800",
  unallocated: "bg-red-50 text-red-800 ring-1 ring-red-200",
  accepted: "bg-blue-50 text-blue-800",
  driver_arrived: "bg-blue-50 text-blue-800",
  on_trip: "bg-blue-600 text-white",
  completed: "bg-green-50 text-green-800",
  cancelled: "bg-slate-100 text-slate-500 line-through decoration-slate-400",
  no_show: "bg-slate-100 text-slate-600",
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STYLES[status]}`}>
      {BOOKING_STATUS_LABELS[status]}
    </span>
  );
}
