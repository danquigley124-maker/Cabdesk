import type { Metadata } from "next";

export const metadata: Metadata = { title: "Settings · CabDesk" };

export default function SettingsPage() {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <p className="mt-2 text-slate-600">Tariffs, zones, vehicle types and auto-dispatch. Coming in build step 10.</p>
    </div>
  );
}
