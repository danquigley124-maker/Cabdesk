import type { Metadata } from "next";

export const metadata: Metadata = { title: "Drivers · CabDesk" };

export default function DriversPage() {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-semibold">Drivers</h1>
      <p className="mt-2 text-slate-600">Driver list with status, current job and shift earnings. Coming in build step 3.</p>
    </div>
  );
}
