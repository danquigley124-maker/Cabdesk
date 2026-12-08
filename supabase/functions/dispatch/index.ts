// Dispatch Edge Function: one engine run (see _shared/dispatch.ts).
// Call it on a timer (pg_cron + pg_net, see README) with the service role key.
// Without GOOGLE_MAPS_API_KEY it simply runs dispatch_tick() in the database.
import { routeEtas, runDispatch } from "../_shared/dispatch.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GOOGLE_KEY = Deno.env.get("GOOGLE_MAPS_API_KEY");

const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" };

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function pickup(bookingId: string) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/bookings?id=eq.${encodeURIComponent(bookingId)}&select=pickup_lat,pickup_lng`, { headers });
  const rows = res.ok ? ((await res.json()) as { pickup_lat: number; pickup_lng: number }[]) : [];
  return rows[0] ? { lat: rows[0].pickup_lat, lng: rows[0].pickup_lng } : null;
}

Deno.serve(async (req) => {
  // Only the scheduler may run dispatch: it calls with the service role key.
  if (req.headers.get("Authorization") !== `Bearer ${SERVICE_KEY}`) {
    return new Response("unauthorised", { status: 401 });
  }
  try {
    const result = await runDispatch({
      rpc, pickup,
      etas: GOOGLE_KEY ? (p, c) => routeEtas(GOOGLE_KEY, p, c) : undefined,
    });
    return Response.json(result);
  } catch (e) {
    console.error(e);
    return Response.json({ error: String(e) }, { status: 500 });
  }
});
