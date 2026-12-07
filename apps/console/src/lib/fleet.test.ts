import { describe, expect, it } from "vitest";
import {
  applyBookingChange, awaitingBookings, displayState, fleetCounts, isMapBooking, mergeDriverRow, sortDrivers,
  type FleetDriver, type MapBooking,
} from "./fleet";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();

const driver = (over: Partial<FleetDriver>): FleetDriver => ({
  id: "d1", status: "available", lat: 51.5, lng: -0.1, heading: null, location_updated_at: ago(5),
  vehicle_id: "v1", name: "Sam", phone: null, plate: "LD21 ABC", vehicle: "Silver Toyota", vehicle_type: "saloon",
  ...over,
});

const booking = (over: Partial<MapBooking>): MapBooking => ({
  id: "b1", number: 1, status: "pending", pickup_address: "x", pickup_lat: 51.5, pickup_lng: -0.1,
  pickup_time: null, passenger_name: null, driver_id: null, ...over,
});

describe("displayState", () => {
  it("uses the driver status while the location is fresh", () => {
    expect(displayState(driver({ status: "busy" }), NOW)).toBe("busy");
  });
  it("marks drivers with no fix for over 60 s as no signal", () => {
    expect(displayState(driver({ location_updated_at: ago(61) }), NOW)).toBe("stale");
    expect(displayState(driver({ location_updated_at: ago(59) }), NOW)).toBe("available");
    expect(displayState(driver({ lat: null }), NOW)).toBe("stale");
  });
  it("keeps offline drivers offline however old their fix", () => {
    expect(displayState(driver({ status: "offline", location_updated_at: ago(9999) }), NOW)).toBe("offline");
  });
});

describe("fleet counts and order", () => {
  const fleet = [
    driver({ id: "a", name: "Zed" }), driver({ id: "b", name: "Amy" }),
    driver({ id: "c", status: "busy" }), driver({ id: "d", status: "offline" }),
    driver({ id: "e", location_updated_at: ago(300) }),
  ];
  it("counts each display state", () => {
    expect(fleetCounts(fleet, NOW)).toEqual({ available: 2, offered: 0, busy: 1, stale: 1, offline: 1 });
  });
  it("sorts available first, then by name", () => {
    expect(sortDrivers(fleet, NOW).map((d) => d.id)).toEqual(["b", "a", "c", "e", "d"]);
  });
});

describe("mergeDriverRow", () => {
  const fleet = new Map([["d1", driver({})]]);
  it("updates position and keeps the name and plate", () => {
    const { fleet: next, needsRefetch } = mergeDriverRow(fleet, {
      id: "d1", status: "busy", lat: 51.6, lng: -0.2, heading: 90, location_updated_at: ago(0), vehicle_id: "v1",
    });
    expect(next.get("d1")).toMatchObject({ status: "busy", lat: 51.6, name: "Sam", plate: "LD21 ABC" });
    expect(needsRefetch).toBe(false);
    expect(fleet.get("d1")!.lat).toBe(51.5); // input not mutated
  });
  it("asks for a refetch for unknown drivers or a vehicle change", () => {
    const row = { id: "d9", status: "available" as const, lat: 1, lng: 1, heading: null, location_updated_at: ago(0), vehicle_id: null };
    expect(mergeDriverRow(fleet, row).needsRefetch).toBe(true);
    expect(mergeDriverRow(fleet, { ...row, id: "d1", vehicle_id: "v2" }).needsRefetch).toBe(true);
  });
});

describe("map bookings", () => {
  it("shows ASAP, active and soon-due pre-booked jobs only", () => {
    expect(isMapBooking(booking({}), NOW)).toBe(true);
    expect(isMapBooking(booking({ status: "on_trip" }), NOW)).toBe(true);
    expect(isMapBooking(booking({ status: "completed" }), NOW)).toBe(false);
    expect(isMapBooking(booking({ pickup_time: new Date(NOW + 30 * 60_000).toISOString() }), NOW)).toBe(true);
    expect(isMapBooking(booking({ pickup_time: new Date(NOW + 5 * 3600_000).toISOString() }), NOW)).toBe(false);
  });
  it("adds, updates and removes pins from realtime changes", () => {
    let m = applyBookingChange(new Map(), booking({}), null, NOW);
    expect(m.size).toBe(1);
    m = applyBookingChange(m, booking({ status: "completed" }), null, NOW);
    expect(m.size).toBe(0);
    m = applyBookingChange(applyBookingChange(m, booking({}), null, NOW), null, "b1", NOW);
    expect(m.size).toBe(0);
  });
  it("lists unallocated jobs first, then oldest", () => {
    const list = awaitingBookings([
      booking({ id: "x", number: 7 }), booking({ id: "y", number: 3 }),
      booking({ id: "z", number: 9, status: "unallocated" }), booking({ id: "w", number: 1, status: "accepted" }),
    ]);
    expect(list.map((b) => b.id)).toEqual(["z", "y", "x"]);
  });
});
