import { NextResponse, type NextRequest } from "next/server";
import { getStaff, serviceArea } from "@/lib/auth";
import { places, PLACES_REGION } from "@/lib/places";

/** Address suggestions for the booking form. Staff only, so the Maps key can't be used by anyone else. */
export async function GET(request: NextRequest) {
  const staff = await getStaff();
  if (!staff) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 3) return NextResponse.json({ suggestions: [] });
  if (q.length > 200) return NextResponse.json({ error: "Query too long" }, { status: 400 });

  try {
    const suggestions = await places().autocomplete(q, {
      sessionToken: request.nextUrl.searchParams.get("session") ?? undefined,
      bias: serviceArea(staff.operator),
      region: PLACES_REGION,
    });
    return NextResponse.json({ suggestions });
  } catch (e) {
    console.error("places autocomplete", e);
    return NextResponse.json({ error: "Address search is unavailable" }, { status: 502 });
  }
}
