const required = (name: string, value: string | undefined): string => {
  if (!value) throw new Error(`Missing ${name}: copy .env.example to apps/console/.env.local and fill it in.`);
  return value;
};

// NEXT_PUBLIC_* must be read with literal property names so Next can inline them.
export const SUPABASE_URL = () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
export const SUPABASE_ANON_KEY = () =>
  required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

/** Optional vector style (MapTiler, Mapbox, Stadia…). Without it the map uses OpenStreetMap raster tiles. */
export const MAP_STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL || null;
