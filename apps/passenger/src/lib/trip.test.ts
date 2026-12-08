import { describe, expect, it } from "vitest";
import {
  dayLabel, etaMinutes, parseSavedPlaces, rebookDraft, timeSlots, tripHeadline, upsertSavedPlace, whenLabel,
} from "./trip";

describe("tripHeadline", () => {
  it("tells a pre-booked passenger not to worry yet", () => {
    expect(tripHeadline("pending", true).title).toBe("Booked");
    expect(tripHeadline("pending", false).title).toBe("Finding you a driver");
  });
  it("is reassuring when auto dispatch gave up", () => {
    expect(tripHeadline("unallocated", false).detail).toMatch(/team/);
  });
});

describe("etaMinutes", () => {
  it("is at least a minute and null without a position", () => {
    const p = { lat: 51.532, lng: -0.124 };
    expect(etaMinutes(p, p)).toBe(1);
    expect(etaMinutes(null, p)).toBeNull();
  });
  it("uses the town-speed estimate: ~3.2 km straight line is ~10 min", () => {
    expect(etaMinutes({ lat: 51.5033, lng: -0.1196 }, { lat: 51.532, lng: -0.124 })).toBe(10);
  });
});

describe("timeSlots", () => {
  const now = new Date(2026, 11, 8, 9, 7);   // Tue 8 Dec 09:07 local
  const slots = timeSlots(now, 2);
  it("starts at least 30 minutes ahead, on a quarter hour", () => {
    expect(slots[0]!.time).toBe("09:45");
    expect(slots[0]!.day).toBe("Today");
  });
  it("runs every 15 minutes to the end of the last day", () => {
    expect(slots[1]!.time).toBe("10:00");
    expect(slots.at(-1)!.time).toBe("23:45");
    expect(slots.at(-1)!.day).toBe("Tomorrow");
  });
  it("labels later days by weekday", () => {
    expect(dayLabel(new Date(2026, 11, 10, 8, 0), now)).toMatch(/Thursday/);
  });
});

describe("whenLabel", () => {
  it("says Now for ASAP", () => {
    expect(whenLabel(null, new Date())).toBe("Now");
  });
  it("shows day and time for pre-bookings", () => {
    const now = new Date(2026, 11, 8, 9, 0);
    expect(whenLabel(new Date(2026, 11, 9, 6, 30).toISOString(), now)).toBe("Tomorrow, 06:30");
  });
});

describe("rebookDraft", () => {
  const past = {
    pickup_address: "Home", pickup_lat: 1, pickup_lng: 2, dropoff_address: "Work", dropoff_lat: 3, dropoff_lng: 4,
    stops: [{ address: "Shop", lat: 5, lng: 6 }], vehicle_type: "mpv", notes: "Ring bell",
  };
  it("copies places, stops, car and notes, leaving now", () => {
    const d = rebookDraft(past);
    expect(d.pickup?.address).toBe("Home");
    expect(d.dropoff?.address).toBe("Work");
    expect(d.stops).toHaveLength(1);
    expect(d.vehicleType).toBe("mpv");
    expect(d.pickupTime).toBeNull();
    expect(d.notes).toBe("Ring bell");
  });
  it("can reverse the trip for the way back", () => {
    const d = rebookDraft(past, true);
    expect([d.pickup?.address, d.dropoff?.address]).toEqual(["Work", "Home"]);
    expect(d.notes).toBe("");
  });
});

describe("saved places", () => {
  const home = { label: "Home", address: "1 A St", lat: 1, lng: 1 };
  it("replaces a place with the same label", () => {
    const next = upsertSavedPlace([home, { label: "Work", address: "W", lat: 2, lng: 2 }], { ...home, label: "home", address: "2 B St" });
    expect(next.map((p) => p.address)).toEqual(["2 B St", "W"]);
  });
  it("ignores malformed rows from the database", () => {
    expect(parseSavedPlaces([home, { label: "x" }, null, "junk"])).toEqual([home]);
    expect(parseSavedPlaces({})).toEqual([]);
  });
});
