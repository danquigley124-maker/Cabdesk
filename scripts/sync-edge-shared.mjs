#!/usr/bin/env node
// Edge Functions run in Deno and are deployed from supabase/functions only, so
// they cannot import packages/shared. This copies the modules they need into
// supabase/functions/_shared. Edit the originals, then run `pnpm sync:edge`.
// packages/edge-functions/sync.test.ts fails when a copy is out of date.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export const COPIES = [
  {
    from: "packages/shared/src/places.ts",
    to: "supabase/functions/_shared/places.ts",
    // Deno needs file extensions; the only import here is one type, so inline it.
    transform: (src) => src.replace('import type { LatLng } from "./types";', "type LatLng = { lat: number; lng: number };"),
  },
];

export function render(copy) {
  const src = readFileSync(join(root, copy.from), "utf8");
  const out = copy.transform(src);
  if (out === src) throw new Error(`${copy.from}: transform no longer applies, update scripts/sync-edge-shared.mjs`);
  return `// GENERATED from ${copy.from} by scripts/sync-edge-shared.mjs. Do not edit here.\n${out}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const copy of COPIES) {
    writeFileSync(join(root, copy.to), render(copy));
    console.log(`${copy.from} -> ${copy.to}`);
  }
}
