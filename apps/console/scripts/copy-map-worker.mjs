// MapLibre 6 runs its tile worker from a separate ES module file and finds it
// next to its own bundle, which Next's bundler moves. Serve a copy from /public
// and point MapLibre at it (see src/components/live-map.tsx).
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve("maplibre-gl/package.json"));
mkdirSync("public", { recursive: true });
copyFileSync(join(dist, "dist", "maplibre-gl-worker.mjs"), join("public", "maplibre-gl-worker.mjs"));
