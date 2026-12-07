import type { Metadata } from "next";

export const metadata: Metadata = { title: "Jobs · CabDesk" };

export default function JobsPage() {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-semibold">Jobs</h1>
      <p className="mt-2 text-slate-600">Job board with filters and the booking form. Coming in build step 3.</p>
    </div>
  );
}
