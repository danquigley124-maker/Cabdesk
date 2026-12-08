import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { Booking, DriverStatus, Offer, Vehicle } from "@cabdesk/shared";
import { supabase } from "./supabase";

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, loading };
}

export type Job = Booking & {
  pickup_lat: number; pickup_lng: number; dropoff_lat: number | null; dropoff_lng: number | null;
};

export type DriverState = {
  name: string | null;
  status: DriverStatus;
  vehicleId: string | null;
  vehicles: Vehicle[];
  offer: (Offer & { booking: Job | null }) | null;
  job: Job | null;
};

const JOB_COLUMNS = "*";

async function load(userId: string): Promise<DriverState> {
  const [driver, profile, vehicles, offers, jobs] = await Promise.all([
    supabase.from("drivers").select("status, vehicle_id").eq("id", userId).single(),
    supabase.from("profiles").select("name").eq("id", userId).single(),
    supabase.from("vehicles").select("*").eq("active", true).order("plate"),
    supabase.from("offers").select("*").eq("driver_id", userId).eq("status", "pending")
      .order("created_at", { ascending: false }).limit(1),
    supabase.from("bookings").select(JOB_COLUMNS).eq("driver_id", userId)
      .in("status", ["accepted", "driver_arrived", "on_trip"]).order("created_at").limit(1),
  ]);
  if (driver.error) throw new Error(driver.error.message);
  const offerRow = (offers.data?.[0] as Offer | undefined) ?? null;
  let offer: DriverState["offer"] = null;
  if (offerRow && Date.parse(offerRow.expires_at) > Date.now()) {
    const { data } = await supabase.from("bookings").select(JOB_COLUMNS).eq("id", offerRow.booking_id).maybeSingle();
    offer = { ...offerRow, booking: (data as Job | null) ?? null };
  }
  return {
    name: profile.data?.name ?? null,
    status: driver.data.status as DriverStatus,
    vehicleId: driver.data.vehicle_id,
    vehicles: (vehicles.data ?? []) as Vehicle[],
    offer,
    job: (jobs.data?.[0] as Job | undefined) ?? null,
  };
}

/**
 * Everything the driver screens need, kept current over one Realtime channel.
 * Any change refetches (the data is small); while Realtime is down it polls
 * every 10 s, and it refetches whenever the app comes back to the foreground.
 */
export function useDriver(userId: string) {
  const [state, setState] = useState<DriverState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const next = await load(userId);
      if (mine === seq.current) { setState(next); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [userId]);

  useEffect(() => {
    // Initial fetch; refresh() only sets state after its await resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    let poll: ReturnType<typeof setInterval> | undefined;
    const channel = supabase.channel(`driver:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "drivers", filter: `id=eq.${userId}` }, () => void refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "offers", filter: `driver_id=eq.${userId}` }, () => void refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `driver_id=eq.${userId}` }, () => void refresh())
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLive(true);
          if (poll) { clearInterval(poll); poll = undefined; }
          void refresh();
        } else {
          setLive(false);
          poll ??= setInterval(() => void refresh(), 10_000);
        }
      });
    const appState = AppState.addEventListener("change", (s) => { if (s === "active") void refresh(); });
    return () => {
      if (poll) clearInterval(poll);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [userId, refresh]);

  return { state, error, live, refresh };
}
