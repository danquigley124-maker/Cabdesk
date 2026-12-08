import { describe, expect, it } from "vitest";
import { alertLabel, newArrivals } from "./alerts";

const job = (id: string) => ({ id, number: Number(id), pickup_address: `Pickup ${id}` });

describe("newArrivals", () => {
  it("announces nothing on the first load", () => {
    expect(newArrivals(null, [job("1"), job("2")])).toEqual([]);
  });
  it("announces only jobs that were not already waiting", () => {
    expect(newArrivals(new Set(["1"]), [job("1"), job("3")])).toEqual([job("3")]);
  });
  it("a job that was dealt with and comes back is announced again", () => {
    const afterAssign = new Set<string>();         // job 1 was assigned, list emptied
    expect(newArrivals(afterAssign, [job("1")])).toEqual([job("1")]);
  });
});

describe("alertLabel", () => {
  it("is singular for one", () => {
    expect(alertLabel(1)).toBe("1 job needs a driver");
    expect(alertLabel(4)).toBe("4 jobs need a driver");
  });
});
