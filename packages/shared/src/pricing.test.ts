import { describe, expect, it } from "vitest";
import { addFix, approximateRoute, haversineKm, isValidLatLng } from "./geo";
import { estimateFare, formatMoney, meterFare, roundFare, type PricingContext } from "./pricing";
import { normalisePhone, toE164, validateBookingInput, type BookingInput } from "./booking-input";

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

// The database works out passenger fares itself (passenger_quote in
// supabase/migrations/20261208000004_passenger.sql). These same routes and
// numbers are checked there in supabase/tests/06_passenger.sql: change both together.
describe("fare parity with the database", () => {
  const saloon = { base: 3.5, per_km: 1.6, per_minute: 0.3, minimum: 8 };
  const mpv = { base: 4.5, per_km: 2.0, per_minute: 0.35, minimum: 10 };
  const kx = { lat: 51.532, lng: -0.124 }, tate = { lat: 51.5076, lng: -0.0994 };
  const bank = { lat: 51.5133, lng: -0.0886 }, near = { lat: 51.533, lng: -0.125 };
  it.each([
    ["King's Cross to Tate Modern", [kx, tate], 13.2, 16.3],
    ["via Bank", [kx, bank, tate], 16.1, 20.0],
    ["minimum fare", [kx, near], 8.0, 10.0],
  ] as const)("%s", (_name, points, saloonFare, mpvFare) => {
    const route = approximateRoute([...points]);
    expect(estimateFare({ tariff: saloon, ...route }).total).toBe(saloonFare);
    expect(estimateFare({ tariff: mpv, ...route }).total).toBe(mpvFare);
  });
});

describe("toE164", () => {
  it("adds the default country code to local numbers", () => {
    expect(toE164("07700 900555")).toBe("+447700900555");
    expect(toE164("0412 345 678", "61")).toBe("+61412345678");
  });
  it("keeps international numbers", () => {
    expect(toE164("+44 7700 900555")).toBe("+447700900555");
    expect(toE164("0044 7700 900555")).toBe("+447700900555");
  });
  it("refuses numbers it can't place", () => {
    expect(toE164("7700 900555")).toBeNull();
    expect(toE164("call me")).toBeNull();
  });
});

// Same contexts and numbers as fare_total() in supabase/tests/07_pricing.sql: change both together.
describe("meterFare parity with the database", () => {
  const ctx = (o: Partial<PricingContext>): PricingContext => ({
    tariff_id: "t", tariff_name: "Standard", vehicle_type: "saloon",
    base: 3.5, per_km: 1.6, per_minute: 0.3, minimum: 8, waiting_per_minute: 0.4,
    multiplier: 1, extras: [], surcharges: [], ...o,
  });
  it("night multiplier, airport extra and waiting time", () => {
    expect(meterFare(ctx({ multiplier: 1.25, extras: [{ name: "Airport pickup", amount: 5 }] }),
      { distanceKm: 4.1637, durationMin: 9.99, waitingMin: 2.5 })).toBe(22.7);
  });
  it("minimum fare", () => {
    expect(meterFare(ctx({}), { distanceKm: 0.5, durationMin: 1 })).toBe(8);
  });
  it("MPV, two extras", () => {
    expect(meterFare(ctx({ base: 4.5, per_km: 2, per_minute: 0.35, minimum: 10, waiting_per_minute: 0.45, multiplier: 1.5,
      extras: [{ name: "a", amount: 2.5 }, { name: "b", amount: 1 }] }),
      { distanceKm: 12.345, durationMin: 31.2, waitingMin: 7 })).toBe(68.4);
  });
  it("the minimum applies before multipliers and extras", () => {
    expect(meterFare(ctx({ multiplier: 2, extras: [{ name: "x", amount: 1 }] }), { distanceKm: 0, durationMin: 0 })).toBe(17);
  });
});

describe("addFix (live meter distance)", () => {
  const at = (s: number) => s * 1000;
  it("adds real movement", () => {
    let m = addFix(0, null, { lat: 51.5, lng: -0.1, at: at(0) });
    m = addFix(m.totalKm, m.last, { lat: 51.501, lng: -0.1, at: at(10) });   // ~111 m in 10 s
    expect(m.totalKm).toBeCloseTo(0.111, 2);
  });
  it("ignores drift while standing still, but keeps measuring from the last real point", () => {
    let m = addFix(0, null, { lat: 51.5, lng: -0.1, at: at(0) });
    for (let i = 1; i <= 20; i++) m = addFix(m.totalKm, m.last, { lat: 51.5 + (i % 2) * 0.00003, lng: -0.1, at: at(i) });
    expect(m.totalKm).toBe(0);
  });
  it("ignores inaccurate fixes and impossible jumps", () => {
    let m = addFix(0, null, { lat: 51.5, lng: -0.1, at: at(0) });
    m = addFix(m.totalKm, m.last, { lat: 51.6, lng: -0.1, at: at(5), accuracy: 200 });
    m = addFix(m.totalKm, m.last, { lat: 51.6, lng: -0.1, at: at(5) });          // 11 km in 5 s
    expect(m.totalKm).toBe(0);
  });
});
