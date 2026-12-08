// Address search for the passenger app: GET ?q=...&session=... for suggestions,
// GET ?id=...&session=... to resolve one to a position. Signed-in users only,
// so the Google key (GOOGLE_MAPS_API_KEY secret) cannot be used by anyone else;
// without a key it uses the free Photon/OpenStreetMap service.
import { placesProvider, type Bias } from "../_shared/places.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const places = placesProvider(Deno.env.get("GOOGLE_MAPS_API_KEY"));
const REGION = Deno.env.get("PLACES_REGION") || undefined;
const LONDON: Bias = { lat: 51.5072, lng: -0.1276, radiusM: 40_000 };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// The gateway has already verified the JWT's signature; refuse the anon key.
function claims(req: Request): { role?: string; sub?: string } | null {
  const token = req.headers.get("Authorization")?.replace(/^Bearer /, "");
  try {
    const part = token?.split(".")[1];
    return part ? JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) : null;
  } catch {
    return null;
  }
}

// Results are biased to the operator's service area (operators.settings.service_area).
const biasCache = new Map<string, { bias: Bias; until: number }>();
async function serviceArea(req: Request, userId: string): Promise<Bias> {
  const hit = biasCache.get(userId);
  if (hit && hit.until > Date.now()) return hit.bias;
  let bias = LONDON;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/operators?select=settings`, {
      headers: { apikey: ANON_KEY, Authorization: req.headers.get("Authorization")! },
    });
    const rows = res.ok ? ((await res.json()) as { settings?: { service_area?: { lat: number; lng: number; radius_m: number } } }[]) : [];
    const area = rows[0]?.settings?.service_area;
    if (area) bias = { lat: area.lat, lng: area.lng, radiusM: area.radius_m };
  } catch {
    // keep the default
  }
  biasCache.set(userId, { bias, until: Date.now() + 10 * 60_000 });
  return bias;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const who = claims(req);
  if (who?.role !== "authenticated" || !who.sub) return json({ error: "Sign in required" }, 401);

  const url = new URL(req.url);
  const session = url.searchParams.get("session") ?? undefined;
  try {
    const id = url.searchParams.get("id");
    if (id) {
      const place = await places.resolve(id, { sessionToken: session });
      return place ? json({ place }) : json({ error: "Place not found" }, 404);
    }
    const q = url.searchParams.get("q")?.trim() ?? "";
    if (q.length < 3) return json({ suggestions: [] });
    if (q.length > 200) return json({ error: "Query too long" }, 400);
    const suggestions = await places.autocomplete(q, { sessionToken: session, bias: await serviceArea(req, who.sub), region: REGION });
    return json({ suggestions });
  } catch (e) {
    console.error("places", e);
    return json({ error: "Address search is unavailable" }, 502);
  }
});
