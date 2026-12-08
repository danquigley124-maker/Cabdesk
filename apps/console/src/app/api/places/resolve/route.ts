import { NextResponse, type NextRequest } from "next/server";
import { getStaff } from "@/lib/auth";
import { places } from "@/lib/places";

/** Turn a chosen suggestion into an address and coordinates. Staff only. */
export async function GET(request: NextRequest) {
  if (!(await getStaff())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!id || id.length > 500) return NextResponse.json({ error: "Missing place" }, { status: 400 });

  try {
    const place = await places().resolve(id, { sessionToken: request.nextUrl.searchParams.get("session") ?? undefined });
    return place ? NextResponse.json({ place }) : NextResponse.json({ error: "Place not found" }, { status: 404 });
  } catch (e) {
    console.error("places resolve", e);
    return NextResponse.json({ error: "Address search is unavailable" }, { status: 502 });
  }
}
