"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Re-renders the current server page when this operator's bookings change.
 * Falls back to refreshing every 15 s while Realtime is disconnected.
 */
export function LiveRefresh({ operatorId, bookingId }: { operatorId: string; bookingId?: string }) {
  const router = useRouter();
  useEffect(() => {
    const db = createClient();
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => router.refresh(), 400);
    };
    const filter = bookingId ? `id=eq.${bookingId}` : `operator_id=eq.${operatorId}`;
    const channel = db.channel(`refresh:${bookingId ?? operatorId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter }, refresh);
    if (bookingId) {
      channel.on("postgres_changes",
        { event: "INSERT", schema: "public", table: "booking_events", filter: `booking_id=eq.${bookingId}` }, refresh);
    }
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        if (poll) { clearInterval(poll); poll = undefined; refresh(); }
      } else if (!poll) {
        poll = setInterval(() => router.refresh(), 15_000);
      }
    });
    return () => {
      clearTimeout(debounce);
      if (poll) clearInterval(poll);
      void db.removeChannel(channel);
    };
  }, [operatorId, bookingId, router]);
  return null;
}
