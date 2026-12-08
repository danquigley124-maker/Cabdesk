import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { activeTariffs } from "@/lib/bookings";
import { BookingForm } from "./booking-form";

export const metadata: Metadata = { title: "New booking · CabDesk" };

export default async function NewBookingPage() {
  const { operator } = await requireStaff();
  const tariffs = await activeTariffs(operator.id);
  return (
    <div className="mx-auto max-w-5xl p-8">
      <Link href="/jobs" className="text-sm text-slate-600 hover:underline">← Jobs</Link>
      <h1 className="mb-6 mt-2 text-2xl font-semibold">New phone booking</h1>
      {tariffs.length === 0
        ? <p className="text-slate-600">Add a tariff in Settings before taking bookings.</p>
        : <BookingForm tariffs={tariffs} currency={operator.currency} />}
    </div>
  );
}
