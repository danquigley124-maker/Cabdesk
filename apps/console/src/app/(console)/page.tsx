import type { Metadata } from "next";
import { requireStaff } from "@/lib/auth";
import { MAP_STYLE_URL } from "@/lib/env";
import { fetchFleet } from "@/lib/fleet-queries";
import { createClient } from "@/lib/supabase/server";
import { FleetView } from "./fleet-view";

export const metadata: Metadata = { title: "Live map · CabDesk" };

export default async function LiveMapPage() {
  const { operator } = await requireStaff();
  const initial = await fetchFleet(await createClient(), operator.id);
  return <FleetView operatorId={operator.id} initial={initial} renderedAt={initial.fetchedAt} styleUrl={MAP_STYLE_URL} />;
}
