import { describe, expect, it } from "vitest";
import { approximateRoute, haversineKm, isValidLatLng } from "./geo";
import { estimateFare, formatMoney, roundFare } from "./pricing";
import { normalisePhone, validateBookingInput, type BookingInput } from "./booking-input";

const KINGS_CROSS = { lat: 51.532, lng: -0.124 };
const TATE_MODERN = { lat: 51.5076, lng: -0.0994 };
const tariff = { base: 3.5, per_km: 1.6, per_minute: 0.3, minimum: 8 };

describe("geo", () => {
  it("measures distances", () => {
    expect(haversineKm(KINGS_CROSS, TATE_MODERN)).toBeCloseTo(3.18, 1);
    expect(haversineKm(KINGS_CROSS, KINGS_CROSS)).toBe(0);
  });
  it("approximates a route through stops", () => {
    const direct = approximateRoute([KINGS_CROSS, TATE_MODERN]);
    const via = approximateRoute([KINGS_CROSS, { lat: 51.5, lng: -0.2 }, TATE_MODERN]);
    expect(via.distanceKm).toBeGreaterThan(direct.distanceKm);
    expect(direct.durationMin).toBeCloseTo((direct.distanceKm / 25) * 60);
  });
  it("validates coordinates", () => {
    expect(isValidLatLng({ lat: 51, lng: 0 })).toBe(true);
    expect(isValidLatLng({ lat: 91, lng: 0 })).toBe(false);
    expect(isValidLatLng({ lat: Number.NaN, lng: 0 })).toBe(false);
    expect(isValidLatLng(null)).toBe(false);
  });
});

describe("estimateFare", () => {
  it("adds base, distance and time", () => {
    const f = estimateFare({ tariff, distanceKm: 4, durationMin: 10 });
    expect(f.total).toBe(roundFare(3.5 + 6.4 + 3));
    expect(f.minimumApplied).toBe(false);
  });
  it("never goes below the minimum", () => {
    const f = estimateFare({ tariff, distanceKm: 0.5, durationMin: 1 });
    expect(f.total).toBe(8);
    expect(f.minimumApplied).toBe(true);
  });
  it("accepts numeric strings from Postgres numeric columns", () => {
    const f = estimateFare({ tariff: { base: "3.50", per_km: "1.60", per_minute: "0.30", minimum: "8.00" } as never, distanceKm: 10, durationMin: 20 });
    expect(f.total).toBe(roundFare(3.5 + 16 + 6));
  });
  it("formats money", () => {
    expect(formatMoney(12.4)).toBe("£12.40");
    expect(formatMoney(null)).toBe("–");
  });
});

describe("booking input", () => {
  const NOW = Date.parse("2026-12-08T10:00:00Z");
  const valid: BookingInput = {
    passengerName: "Mrs Patel", passengerPhone: "+44 7700 900301",
    pickup: { address: "10 Oxford Street", lat: 51.5165, lng: -0.134 }, dropoff: null, stops: [],
    pickupTime: null, vehicleType: "saloon", paymentMethod: "cash", notes: "",
  };
  const opts = { now: NOW, requirePhone: true, vehicleTypes: ["saloon", "mpv"] };

  it("accepts a valid phone booking", () => {
    expect(validateBookingInput(valid, opts)).toEqual({});
  });
  it("flags each missing or bad field", () => {
    const e = validateBookingInput({
      ...valid, passengerName: " ", passengerPhone: "12", pickup: null,
      dropoff: { address: "x", lat: 999, lng: 0 }, pickupTime: "2026-12-08T09:00:00Z", vehicleType: "bus",
    }, opts);
    expect(Object.keys(e).sort()).toEqual(["dropoff", "passengerName", "passengerPhone", "pickup", "pickupTime", "vehicleType"]);
  });
  it("rejects bookings too far ahead", () => {
    expect(validateBookingInput({ ...valid, pickupTime: "2027-06-01T10:00:00Z" }, opts).pickupTime).toMatch(/90 days/);
  });
  it("normalises phone numbers", () => {
    expect(normalisePhone(" +44 (7700) 900-301 ")).toBe("+447700900301");
    expect(normalisePhone("abc")).toBeNull();
  });
});
