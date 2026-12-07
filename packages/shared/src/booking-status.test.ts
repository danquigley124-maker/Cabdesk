import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOOKING_TRANSITIONS, canTransition, isActive, isTerminal, NEXT_DRIVER_STEP } from "./booking-status";
import { BOOKING_STATUSES, type BookingStatus } from "./types";

const functionsSql = readFileSync(
  fileURLToPath(new URL("../../../supabase/migrations/20261207000002_functions.sql", import.meta.url)),
  "utf8",
);

/** Parse the `when 'x' then p_to in (...)` lines of booking_transition_allowed(). */
const sqlTransitions = (): Record<string, string[]> => {
  const body = functionsSql.split("booking_transition_allowed(")[1]!.split("$$")[1]!;
  const rules: Record<string, string[]> = {};
  for (const m of body.matchAll(/when '(\w+)'\s+then p_to in \(([^)]*)\)/g)) {
    rules[m[1]!] = [...m[2]!.matchAll(/'(\w+)'/g)].map((x) => x[1]!);
  }
  return rules;
};

describe("booking status machine", () => {
  it("matches the database's transition rules exactly", () => {
    const sql = sqlTransitions();
    for (const s of BOOKING_STATUSES) {
      expect([...BOOKING_TRANSITIONS[s]].sort(), s).toEqual((sql[s] ?? []).sort());
    }
  });

  it("follows the happy path", () => {
    const path: BookingStatus[] = ["pending", "offered", "accepted", "driver_arrived", "on_trip", "completed"];
    path.slice(1).forEach((to, i) => expect(canTransition(path[i]!, to)).toBe(true));
  });

  it("treats completed, cancelled and no_show as terminal", () => {
    expect(BOOKING_STATUSES.filter(isTerminal)).toEqual(["completed", "cancelled", "no_show"]);
  });

  it("does not let a trip in progress be cancelled", () => {
    expect(canTransition("on_trip", "cancelled")).toBe(false);
  });

  it("only offers driver steps that are valid transitions", () => {
    for (const [from, step] of Object.entries(NEXT_DRIVER_STEP)) {
      expect(canTransition(from as BookingStatus, step!.to)).toBe(true);
      expect(isActive(from as BookingStatus)).toBe(true);
    }
  });
});
