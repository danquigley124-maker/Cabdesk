// Pure driver-app rules, kept free of React Native imports so they unit-test in Node.

/** Spec section 6: every 5 s while online, every 2 s on a job. */
export function locationIntervals(onJob: boolean) {
  return onJob
    ? { timeIntervalMs: 2_000, distanceM: 5 }
    : { timeIntervalMs: 5_000, distanceM: 15 };
}

export function offerSecondsLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
}

export type NavApp = "google" | "apple" | "waze";

/** Deep links that open turn-by-turn navigation to a point. */
export function navigationUrl(app: NavApp, dest: { lat: number; lng: number }): string {
  const ll = `${dest.lat},${dest.lng}`;
  switch (app) {
    case "google": return `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`;
    case "apple": return `https://maps.apple.com/?daddr=${ll}&dirflg=d`;
    case "waze": return `https://waze.com/ul?ll=${ll}&navigate=yes`;
  }
}

export type CompletedTrip = { fare_final: number | null; fare_estimate: number | null; updated_at: string };

/** Totals for the earnings screen. Day and week boundaries are the phone's local time. */
export function earningsSummary(trips: CompletedTrip[], now: Date) {
  const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
  const startOfWeek = new Date(startOfDay);
  startOfWeek.setDate(startOfWeek.getDate() - ((startOfWeek.getDay() + 6) % 7)); // Monday
  const fare = (t: CompletedTrip) => Number(t.fare_final ?? t.fare_estimate ?? 0);
  const sum = (from: Date) => {
    const list = trips.filter((t) => Date.parse(t.updated_at) >= from.getTime());
    return { trips: list.length, total: Math.round(list.reduce((a, t) => a + fare(t), 0) * 100) / 100 };
  };
  return { today: sum(startOfDay), week: sum(startOfWeek) };
}
