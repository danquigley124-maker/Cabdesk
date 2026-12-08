import { describe, expect, it, vi } from "vitest";
import { estimateEtaSeconds, rankCandidates, routeEtas, runDispatch, type Candidate, type DispatchDeps } from "../../supabase/functions/_shared/dispatch.ts";

const cand = (id: string, distance_m: number, idle_s: number | null, rank = 1): Candidate =>
  ({ driver_id: id, distance_m, idle_s, lat: 51.5, lng: -0.12, rank });

describe("rankCandidates", () => {
  it("puts the shortest drive first, whatever the straight-line distance", () => {
    // B is closer as the crow flies but the river is in the way.
    const ranked = rankCandidates([cand("b", 800, 60), cand("a", 1500, 60)], new Map([["a", 180], ["b", 540]]));
    expect(ranked.map((c) => c.driver_id)).toEqual(["a", "b"]);
    expect(ranked[0]).toMatchObject({ eta_s: 180, eta_source: "route" });
  });

  it("within the same minute, the driver waiting longest since a job goes first", () => {
    const ranked = rankCandidates([cand("busy", 900, 120), cand("idle", 1000, 1800)], new Map([["busy", 130], ["idle", 170]]));
    expect(ranked.map((c) => c.driver_id)).toEqual(["idle", "busy"]);
  });

  it("treats a driver with no job yet as waiting longest", () => {
    const ranked = rankCandidates([cand("x", 900, 50_000), cand("new", 900, null)], new Map([["x", 100], ["new", 100]]));
    expect(ranked[0]!.driver_id).toBe("new");
  });

  it("estimates drivers the route service had no answer for", () => {
    const ranked = rankCandidates([cand("a", 3000, 0), cand("b", 600, 0)], new Map([["a", 400]]));
    expect(ranked.map((c) => [c.driver_id, c.eta_source])).toEqual([["b", "estimate"], ["a", "route"]]);
    expect(ranked[0]!.eta_s).toBe(estimateEtaSeconds(600));
  });

  it("estimate matches the console: 1.3x road factor at 25 km/h", () => {
    expect(estimateEtaSeconds(1000)).toBe(187);
  });
});

describe("routeEtas", () => {
  const pickup = { lat: 51.532, lng: -0.124 };
  const cands = [cand("a", 1000, 0), cand("b", 2000, 0), cand("c", 3000, 0)];

  it("asks for driving times from each driver to the pickup and reads the matrix", async () => {
    const fetchImpl = vi.fn(async () => Response.json([
      { duration: "321s", condition: "ROUTE_EXISTS" },                    // originIndex 0 is omitted
      { originIndex: 2, duration: "95.4s", condition: "ROUTE_EXISTS" },
      { originIndex: 1, condition: "ROUTE_NOT_FOUND" },
    ]));
    const etas = await routeEtas("KEY", pickup, cands, fetchImpl as unknown as typeof fetch);
    expect([...etas]).toEqual([["a", 321], ["c", 95]]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("computeRouteMatrix");
    expect((init.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("KEY");
    const body = JSON.parse(init.body as string);
    expect(body.origins).toHaveLength(3);
    expect(body.destinations[0].waypoint.location.latLng).toEqual({ latitude: 51.532, longitude: -0.124 });
  });

  it("falls back (empty map) on an error response or network failure", async () => {
    const bad = vi.fn(async () => new Response("quota", { status: 429 }));
    expect((await routeEtas("K", pickup, cands, bad as unknown as typeof fetch)).size).toBe(0);
    const down = vi.fn(async () => { throw new TypeError("network"); });
    expect((await routeEtas("K", pickup, cands, down as unknown as typeof fetch)).size).toBe(0);
  });

  it("does not call the API with no candidates", async () => {
    const f = vi.fn();
    await routeEtas("K", pickup, [], f as unknown as typeof fetch);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("runDispatch", () => {
  function fakeDb(taken: string[] = []) {
    const calls: [string, Record<string, unknown>][] = [];
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      switch (name) {
        case "dispatch_tick": return { expired: 1, unallocated: 0, offered: args.p_offer ? 2 : 0 };
        case "dispatch_due_bookings": return ["b1", "b2"];
        case "dispatch_candidates": return args.p_booking === "b1" ? [cand("near", 500, 0), cand("far", 2500, 0)] : [];
        case "dispatch_offer": return taken.includes(args.p_driver as string) ? null : `offer-${args.p_driver}`;
      }
      throw new Error(name);
    });
    return { calls, rpc: rpc as DispatchDeps["rpc"] };
  }

  it("without a maps key, the database does the whole run", async () => {
    const db = fakeDb();
    const r = await runDispatch({ rpc: db.rpc, pickup: async () => null });
    expect(r).toEqual({ expired: 1, unallocated: 0, offered: 2, ranking: "distance" });
    expect(db.calls).toEqual([["dispatch_tick", { p_offer: true }]]);
  });

  it("with ETAs, offers each due booking to the fastest driver", async () => {
    const db = fakeDb();
    const etas = vi.fn(async () => new Map([["near", 900], ["far", 200]]));  // 'far' is on a quicker road
    const r = await runDispatch({ rpc: db.rpc, pickup: async () => ({ lat: 51.5, lng: -0.1 }), etas });
    expect(r).toEqual({ expired: 1, unallocated: 0, offered: 1, ranking: "eta" });
    expect(db.calls[0]).toEqual(["dispatch_tick", { p_offer: false }]);
    expect(db.calls.filter(([n]) => n === "dispatch_offer")).toEqual([["dispatch_offer", { p_booking: "b1", p_driver: "far" }]]);
    expect(etas).toHaveBeenCalledTimes(1);  // b2 had no candidates: no route call
  });

  it("if the best driver was just taken, tries the next", async () => {
    const db = fakeDb(["far"]);
    const r = await runDispatch({ rpc: db.rpc, pickup: async () => ({ lat: 51.5, lng: -0.1 }), etas: async () => new Map([["far", 100], ["near", 400]]) });
    expect(r.offered).toBe(1);
    expect(db.calls.filter(([n]) => n === "dispatch_offer").map(([, a]) => a.p_driver)).toEqual(["far", "near"]);
  });
});
