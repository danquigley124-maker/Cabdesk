"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { alertLabel, newArrivals, type UnallocatedJob } from "@/lib/alerts";

const POLL_MS = 15_000;
const TOAST_MS = 20_000;

type Toast = UnallocatedJob & { key: string };

/**
 * The dispatcher alert (spec section 4): when auto dispatch gives up on a job it
 * goes 'unallocated', and every open console shows a toast with a chime, plus a
 * standing count in the sidebar until someone deals with it.
 */
export function DispatchAlerts({ operatorId }: { operatorId: string }) {
  const [jobs, setJobs] = useState<UnallocatedJob[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const known = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from("bookings").select("id, number, pickup_address")
      .eq("operator_id", operatorId).eq("status", "unallocated")
      .order("updated_at").returns<UnallocatedJob[]>();
    if (error || !data) return;
    const fresh = newArrivals(known.current, data);
    known.current = new Set(data.map((j) => j.id));
    setJobs(data);
    if (fresh.length) {
      chime();
      setToasts((t) => [...t, ...fresh.map((j) => ({ ...j, key: `${j.id}:${Date.now()}` }))]);
    }
  }, [operatorId]);

  useEffect(() => {
    const db = createClient();
    let poll: ReturnType<typeof setInterval> | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const reload = () => { clearTimeout(debounce); debounce = setTimeout(() => void load(), 300); };
    // load() only sets state after its query resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const channel = db.channel(`alerts:${operatorId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `operator_id=eq.${operatorId}` },
        (msg) => {
          // Only changes into or out of 'unallocated' matter.
          const was = (msg.old as { status?: string } | null)?.status;
          const now = (msg.new as { status?: string } | null)?.status;
          if (was === "unallocated" || now === "unallocated") reload();
        })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (poll) { clearInterval(poll); poll = undefined; reload(); }
        } else if (!poll) {
          poll = setInterval(() => void load(), POLL_MS);
        }
      });
    return () => {
      clearTimeout(debounce);
      if (poll) clearInterval(poll);
      void db.removeChannel(channel);
    };
  }, [operatorId, load]);

  // Toasts go away on their own; the sidebar count stays.
  useEffect(() => {
    if (!toasts.length) return;
    const t = setTimeout(() => setToasts((all) => all.slice(1)), TOAST_MS);
    return () => clearTimeout(t);
  }, [toasts]);

  const dismiss = (key: string) => setToasts((all) => all.filter((t) => t.key !== key));
  const stillWaiting = new Set(jobs.map((j) => j.id));

  return (
    <>
      {jobs.length > 0 && (
        <Link href={{ pathname: "/jobs", query: { tab: "waiting" } }}
          className="mx-1 mt-4 flex items-center gap-2 rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-500">
          <span className="relative flex size-2.5" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-white opacity-75" />
            <span className="relative inline-flex size-2.5 rounded-full bg-white" />
          </span>
          {alertLabel(jobs.length)}
        </Link>
      )}
      <div className="pointer-events-none fixed right-4 top-4 z-50 flex w-80 flex-col gap-2" role="status" aria-live="assertive">
        {toasts.filter((t) => stillWaiting.has(t.id)).map((t) => (
          <div key={t.key} className="pointer-events-auto rounded-lg border border-red-200 bg-white p-3 shadow-lg">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-red-700">Job #{t.number} needs a driver</div>
                <div className="truncate text-sm text-slate-600">{t.pickup_address}</div>
              </div>
              <button type="button" onClick={() => dismiss(t.key)} aria-label="Dismiss"
                className="text-slate-400 hover:text-slate-700">×</button>
            </div>
            <Link href={`/jobs/${t.id}`} onClick={() => dismiss(t.key)}
              className="mt-2 inline-block text-sm font-medium text-slate-900 underline">Assign a driver</Link>
          </div>
        ))}
      </div>
    </>
  );
}

// Two short tones. Browsers allow audio once the dispatcher has interacted with
// the page, which is always the case in a working console; otherwise it is silent.
function chime() {
  try {
    const ctx = new AudioContext();
    [880, 660].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.17);
    });
    setTimeout(() => void ctx.close(), 1000);
  } catch {
    // no audio available
  }
}
