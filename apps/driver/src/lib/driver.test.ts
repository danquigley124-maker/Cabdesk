import { describe, expect, it } from "vitest";
import { earningsSummary, locationIntervals, navigationUrl, offerSecondsLeft } from "./policy";
import { isNetworkError, memoryStore, Outbox, type OutboxItem, type SendResult } from "./outbox";

describe("policy", () => {
  it("reports location faster on a job", () => {
    expect(locationIntervals(false).timeIntervalMs).toBe(5000);
    expect(locationIntervals(true).timeIntervalMs).toBe(2000);
  });
  it("counts the offer down and stops at zero", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    expect(offerSecondsLeft("2026-12-08T10:00:20Z", now)).toBe(20);
    expect(offerSecondsLeft("2026-12-08T10:00:19.2Z", now)).toBe(20);
    expect(offerSecondsLeft("2026-12-08T09:59:00Z", now)).toBe(0);
  });
  it("builds navigation links", () => {
    const d = { lat: 51.53, lng: -0.12 };
    expect(navigationUrl("google", d)).toContain("destination=51.53,-0.12");
    expect(navigationUrl("apple", d)).toContain("daddr=51.53,-0.12");
    expect(navigationUrl("waze", d)).toContain("ll=51.53,-0.12&navigate=yes");
  });
  it("sums today and this week (weeks start Monday)", () => {
    const now = new Date(2026, 11, 9, 15, 0); // Wed 9 Dec 2026, local time
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const s = earningsSummary([
      { fare_final: 12.4, fare_estimate: 10, updated_at: at(9, 9) },
      { fare_final: null, fare_estimate: 8, updated_at: at(9, 11) },
      { fare_final: 20, fare_estimate: null, updated_at: at(7, 10) },   // Monday
      { fare_final: 99, fare_estimate: null, updated_at: at(6, 10) },   // Sunday, last week
    ], now);
    expect(s.today).toEqual({ trips: 2, total: 20.4 });
    expect(s.week).toEqual({ trips: 3, total: 40.4 });
  });
});

describe("outbox", () => {
  const item = (bookingId: string, status: "driver_arrived" | "on_trip" = "on_trip"): OutboxItem =>
    ({ kind: "advance", bookingId, status, at: 0 });

  it("sends in order and empties the queue", async () => {
    const sent: string[] = [];
    const store = memoryStore([item("a"), item("b")]);
    const r = await new Outbox(store, async (i) => { sent.push(i.bookingId); return { ok: true }; }).flush();
    expect(sent).toEqual(["a", "b"]);
    expect(r.sent).toBe(2);
    expect(store.items).toEqual([]);
  });
  it("stops at a network failure and keeps the rest for later", async () => {
    const store = memoryStore([item("a"), item("b"), item("c")]);
    let calls = 0;
    const send = async (): Promise<SendResult> => (++calls === 2 ? { ok: false, retryable: true, message: "offline" } : { ok: true });
    const r = await new Outbox(store, send).flush();
    expect(r.sent).toBe(1);
    expect(store.items.map((i) => (i as { bookingId: string }).bookingId)).toEqual(["b", "c"]);
  });
  it("drops items the server refuses so the queue can't jam", async () => {
    const store = memoryStore([item("a"), item("b")]);
    const r = await new Outbox(store, async (i) =>
      i.bookingId === "a" ? { ok: false, retryable: false, message: "booking not found" } : { ok: true }).flush();
    expect(r).toEqual({ sent: 1, dropped: ["booking not found"] });
    expect(store.items).toEqual([]);
  });
  it("runs one flush at a time", async () => {
    const store = memoryStore([item("a")]);
    let calls = 0;
    const box = new Outbox(store, async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return { ok: true }; });
    await Promise.all([box.flush(), box.flush()]);
    expect(calls).toBe(1);
  });
  it("tells network failures from server refusals", () => {
    expect(isNetworkError({ message: "TypeError: Network request failed" })).toBe(true);
    expect(isNetworkError({ message: "booking not found", code: "P0002" })).toBe(false);
    expect(isNetworkError({ message: "Bad gateway", status: 502 })).toBe(true);
    expect(isNetworkError({ message: "Forbidden", status: 403 })).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });
});
