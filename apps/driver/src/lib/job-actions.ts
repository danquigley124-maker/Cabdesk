import AsyncStorage from "@react-native-async-storage/async-storage";
import { isNetworkError, Outbox, type OutboxItem, type OutboxStore, type SendResult } from "./outbox";
import { supabase } from "./supabase";

const KEY = "cabdesk.outbox.v1";

const store: OutboxStore = {
  async load() {
    try { return JSON.parse((await AsyncStorage.getItem(KEY)) ?? "[]") as OutboxItem[]; } catch { return []; }
  },
  async save(items) { await AsyncStorage.setItem(KEY, JSON.stringify(items)); },
};

async function send(item: OutboxItem): Promise<SendResult> {
  try {
    const { error } = item.kind === "advance"
      ? await supabase.rpc("driver_advance_booking", { p_booking: item.bookingId, p_status: item.status, p_at: new Date(item.at).toISOString() })
      : await supabase.rpc("driver_release_booking", { p_booking: item.bookingId, p_reason: item.reason });
    if (!error) return { ok: true };
    return { ok: false, retryable: isNetworkError(error), message: error.message };
  } catch (e) {
    return { ok: false, retryable: true, message: String(e) };
  }
}

export const outbox = new Outbox(store, send);

/**
 * Do a job action now, or queue it if there's no signal. Returns "sent",
 * "queued", or throws with the server's reason when it refused.
 */
export async function runJobAction(item: OutboxItem): Promise<"sent" | "queued"> {
  // Anything already queued must go first, to keep the order.
  if ((await outbox.size()) > 0) {
    await outbox.enqueue(item);
    const r = await outbox.flush();
    return (await outbox.size()) === 0 && r.dropped.length === 0 ? "sent" : "queued";
  }
  const r = await send(item);
  if (r.ok) return "sent";
  if (r.retryable) { await outbox.enqueue(item); return "queued"; }
  throw new Error(r.message);
}
