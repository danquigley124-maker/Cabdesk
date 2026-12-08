import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import type { Operator, Profile } from "@cabdesk/shared";
import { createClient } from "@/lib/supabase/server";

export type StaffSession = { profile: Profile & { role: "dispatcher" | "admin" }; operator: Operator };

export const STAFF_ROLES = ["dispatcher", "admin"] as const;
export const isStaffRole = (role: string | null | undefined): role is (typeof STAFF_ROLES)[number] =>
  role === "dispatcher" || role === "admin";

/**
 * The signed-in staff member, or null. Verifies the session with the auth
 * server, then loads the profile: only dispatchers and admins count.
 * Cached per request.
 */
export const getStaff = cache(async (): Promise<StaffSession | null> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, operator_id, role, name, phone, email, push_token")
    .eq("id", auth.user.id)
    .single<Profile>();
  if (!profile || !isStaffRole(profile.role) || !profile.operator_id) return null;

  const { data: operator } = await supabase
    .from("operators")
    .select("id, name, currency, timezone, licence_number, settings, created_at")
    .eq("id", profile.operator_id)
    .single<Operator>();
  if (!operator) return null;

  return { profile: profile as StaffSession["profile"], operator };
});

/** For pages: the staff session, or a redirect to the login page. */
export const requireStaff = async (): Promise<StaffSession> => {
  const staff = await getStaff();
  if (!staff) redirect("/login?error=not-staff");
  return staff;
};

/** Centre and radius used to bias address search to the operator's area. */
export function serviceArea(operator: Operator) {
  const area = (operator.settings as { service_area?: { lat: number; lng: number; radius_m: number } }).service_area;
  return area
    ? { lat: area.lat, lng: area.lng, radiusM: area.radius_m }
    : { lat: 51.5072, lng: -0.1276, radiusM: 40_000 }; // London
}
