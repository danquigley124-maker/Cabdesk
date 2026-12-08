import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { COPIES, render } from "../../scripts/sync-edge-shared.mjs";

describe("supabase/functions/_shared copies", () => {
  it.each(COPIES as { from: string; to: string }[])("$to is up to date with $from (run pnpm sync:edge)", (copy) => {
    const current = readFileSync(join(__dirname, "../..", copy.to), "utf8");
    expect(current).toBe(render(copy));
  });
});
