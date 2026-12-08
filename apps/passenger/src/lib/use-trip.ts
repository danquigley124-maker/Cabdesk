import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import type { Booking } from "@cabdesk/shared";
import { supabase } from "./supabase";
import { isActive } from "./trip";

export type TripBooking = Booking & {
  pickup_lat: number; pickup_lng: number; dropoff_lat: number | null; dropoff_lng: number | null;
  rating: number | null; cancellation_fee: number | null;
};
export type TripDriver = {
  driver_id: string; name: string; rating: number | null;
  make: string | null; model: string | null; colour: string | null; plate: string | null; vehicle_type: string | null;
};
export type CarPosition = { lat: number; lng: number; heading: number | null; updatedAt: string | null };

const POLL_MS = 10_000;

/**
 * One booking, its driver and the car's live position. Realtime for the
 * booking row and the driver row; a 10 s refresh while Realtime is down and
 * whenever the app returns to the foreground.
 */
export function useTrip(bookingId: string) {
  const [booking, setBooking] = useState<TripBooking | null>(null);
  const [driver, setDriver] = useState<TripDriver | null>(null);
  const [car, setCar] = useState<CarPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);

  const loadCar = useCallback(async (driverId: string) => {
    const { data } = await supabase.from("drivers").select("lat, lng, heading, location_updated_at").eq("id", driverId).maybeSingle();
    if (data?.lat != null && data.lng != null) setCar({ lat: data.lat, lng: data.lng, heading: data.heading, updatedAt: data.location_updated_at });
  }, []);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from("bookings").select("*").eq("id", bookingId).maybeSingle<TripBooking>();
    if (error) { setError("Can't reach CabDesk. Retrying…"); return; }
    setError(null);
    if (!data) { setError("Booking not found."); return; }
    setBooking(data);
    if (data.driver_id) {
      const d = await supabase.rpc("passenger_trip_driver", { p_booking: bookingId });
      setDriver(((d.data as TripDriver[] | null) ?? [])[0] ?? null);
      if (isActive(data.status)) await loadCar(data.driver_id); else setCar(null);
    } else {
      setDriver(null); setCar(null);
    }
  }, [bookingId, loadCar]);

  // Booking row.
  useEffect(() => {
    // refresh() only sets state after its queries resolve.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    let poll: ReturnType<typeof setInterval> | undefined;
    const channel = supabase.channel(`trip:${bookingId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "bookings", filter: `id=eq.${bookingId}` },
        () => void refresh())
      .subscribe((status) => {
        const ok = status === "SUBSCRIBED";
        setLive(ok);
        if (ok && poll) { clearInterval(poll); poll = undefined; void refresh(); }
        if (!ok && !poll) poll = setInterval(() => void refresh(), POLL_MS);
      });
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") void refresh(); });
    return () => { if (poll) clearInterval(poll); sub.remove(); void supabase.removeChannel(channel); };
  }, [bookingId, refresh]);

  // The car, while the trip is live.
  const driverId = booking && isActive(booking.status) ? booking.driver_id : null;
  useEffect(() => {
    if (!driverId) return;
    const channel = supabase.channel(`car:${driverId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "drivers", filter: `id=eq.${driverId}` },
        (msg) => {
          const d = msg.new as { lat: number | null; lng: number | null; heading: number | null; location_updated_at: string | null };
          if (d.lat != null && d.lng != null) setCar({ lat: d.lat, lng: d.lng, heading: d.heading, updatedAt: d.location_updated_at });
        })
      .subscribe();
    const poll = setInterval(() => void loadCar(driverId), POLL_MS);   // cheap, and covers a dropped channel
    return () => { clearInterval(poll); void supabase.removeChannel(channel); };
  }, [driverId, loadCar]);

  return { booking, driver, car, error, live, refresh };
}
