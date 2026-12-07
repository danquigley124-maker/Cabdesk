"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { applyBookingChange, mergeDriverRow, type DriverRow, type FleetDriver, type MapBooking } from "./fleet";
import { fetchFleet } from "./fleet-queries";

export type Connection = "connecting" | "live" | "polling";

const POLL_MS = 10_000;
const TICK_MS = 5_000;

const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));

/**
 * Drivers and map bookings for one operator, kept current over Supabase
 * Realtime. If the channel drops it polls every 10 s until it reconnects, then
 * refetches once to catch anything missed (spec section 8, reliability).
 */
export function useLiveFleet(
  operatorId: string,
  initial: { drivers: FleetDriver[]; bookings: MapBooking[] },
  /** Server render time, so server and browser render the same "x s ago" text. */
  renderedAt: number,
) {
  const [drivers, setDrivers] = useState(() => byId(initial.drivers));
  const [bookings, setBookings] = useState(() => byId(initial.bookings));
  const [connection, setConnection] = useState<Connection>("connecting");
  const [now, setNow] = useState(renderedAt);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const everDisconnected = useRef(false);

  const refetch = useCallback(async () => {
    try {
      const fresh = await fetchFleet(createClient(), operatorId);
      setDrivers(byId(fresh.drivers));
      setBookings(byId(fresh.bookings));
    } catch (e) {
      console.warn("fleet refetch failed", e);
    }
  }, [operatorId]);

  // Re-render periodically so "no signal" and pre-booked pins update without events.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const db = createClient();
    const stopPolling = () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
      pollTimer.current = null;
    };
    const startPolling = () => {
      if (!pollTimer.current) pollTimer.current = setInterval(refetch, POLL_MS);
    };

    const channel = db
      .channel(`fleet:${operatorId}`)
      .on("postgres_changes",
        { event: "*", schema: "public", table: "drivers", filter: `operator_id=eq.${operatorId}` },
        (msg) => {
          if (msg.eventType === "DELETE") {
            const id = (msg.old as { id?: string }).id;
            if (id) setDrivers((m) => { const n = new Map(m); n.delete(id); return n; });
            return;
          }
          let refetchNeeded = false;
          setDrivers((m) => {
            const r = mergeDriverRow(m, msg.new as DriverRow);
            refetchNeeded = r.needsRefetch;
            return r.fleet;
          });
          if (refetchNeeded) void refetch();
        })
      .on("postgres_changes",
        { event: "*", schema: "public", table: "bookings", filter: `operator_id=eq.${operatorId}` },
        (msg) => {
          const t = Date.now();
          if (msg.eventType === "DELETE") {
            setBookings((m) => applyBookingChange(m, null, (msg.old as { id: string }).id, t));
          } else {
            setBookings((m) => applyBookingChange(m, msg.new as MapBooking, null, t));
          }
        })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          stopPolling();
          setConnection("live");
          if (everDisconnected.current) void refetch();
        } else {
          everDisconnected.current = true;
          setConnection("polling");
          startPolling();
        }
      });

    return () => {
      stopPolling();
      void db.removeChannel(channel);
    };
  }, [operatorId, refetch]);

  return { drivers, bookings, connection, now };
}
