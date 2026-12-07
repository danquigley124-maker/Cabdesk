import type { Metadata } from "next";

export const metadata: Metadata = { title: "Reports · CabDesk" };

export default function ReportsPage() {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-semibold">Reports</h1>
      <p className="mt-2 text-slate-600">Jobs per day, revenue, cancellations and CSV export. Coming in build step 10.</p>
    </div>
  );
}
