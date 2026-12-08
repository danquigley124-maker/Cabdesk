/**
 * Job actions taken while the phone has no signal are queued here and sent in
 * order once it returns (spec section 6, "offline job queue"). The RPCs they
 * call are idempotent, so sending one twice is harmless.
 */
export type OutboxItem =
  | { kind: "advance"; bookingId: string; status: "driver_arrived" | "on_trip" | "completed" | "no_show"; fare?: number; at: number }
  | { kind: "release"; bookingId: string; reason: string; at: number };

export interface OutboxStore {
  load(): Promise<OutboxItem[]>;
  save(items: OutboxItem[]): Promise<void>;
}

export type SendResult = { ok: true } | { ok: false; retryable: boolean; message: string };

/** No HTTP status and a transport-sounding message: the request never reached the server. */
export function isNetworkError(err: { message?: string; code?: string; status?: number } | null | undefined): boolean {
  if (!err) return false;
  if (err.status && err.status > 0) return err.status >= 500 || err.status === 408 || err.status === 429;
  if (err.code) return false; // Postgres error codes mean the server answered
  return /network|fetch|timed? ?out|offline|abort/i.test(err.message ?? "");
}

export class Outbox {
  private flushing: Promise<{ sent: number; dropped: string[] }> | null = null;
  constructor(private store: OutboxStore, private send: (item: OutboxItem) => Promise<SendResult>) {}

  async enqueue(item: OutboxItem) {
    const items = await this.store.load();
    await this.store.save([...items, item].slice(-200));
  }

  async size() {
    return (await this.store.load()).length;
  }

  /** Send queued items in order. Stops at the first network failure; drops items the server refuses. */
  flush(): Promise<{ sent: number; dropped: string[] }> {
    this.flushing ??= (async () => {
      let items = await this.store.load();
      let sent = 0;
      const dropped: string[] = [];
      while (items.length) {
        const r = await this.send(items[0]!);
        if (!r.ok && r.retryable) break;
        if (!r.ok) dropped.push(r.message);
        else sent++;
        items = items.slice(1);
        await this.store.save(items);
      }
      return { sent, dropped };
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }
}

export const memoryStore = (initial: OutboxItem[] = []): OutboxStore & { items: OutboxItem[] } => {
  const s = {
    items: initial,
    load: async () => s.items,
    save: async (items: OutboxItem[]) => { s.items = items; },
  };
  return s;
};
