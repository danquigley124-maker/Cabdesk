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
 * The console's access check. Verifies the session with the auth server, then
 * loads the profile: only dispatchers and admins get in. Cached per request.
 */
export const requireStaff = cache(async (): Promise<StaffSession> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, operator_id, role, name, phone, email, push_token")
    .eq("id", auth.user.id)
    .single<Profile>();
  if (!profile || !isStaffRole(profile.role) || !profile.operator_id) redirect("/login?error=not-staff");

  const { data: operator } = await supabase
    .from("operators")
    .select("id, name, currency, timezone, licence_number, settings, created_at")
    .eq("id", profile.operator_id)
    .single<Operator>();
  if (!operator) redirect("/login?error=not-staff");

  return { profile: profile as StaffSession["profile"], operator };
});
