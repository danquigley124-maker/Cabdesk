"use server";

import { redirect } from "next/navigation";
import { isAuthApiError, isAuthRetryableFetchError, type AuthError } from "@supabase/supabase-js";
import { isStaffRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type LoginState = { error: string | null; email: string };

/** Only allow same-site relative redirects after login. */
const safeNext = (next: FormDataEntryValue | null) =>
  typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/";

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password.", email };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { error: signInErrorMessage(error), email };

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user.id).single();
  if (!isStaffRole(profile?.role)) {
    await supabase.auth.signOut();
    return { error: "This console is for dispatchers and admins. Drivers and passengers use the apps.", email };
  }
  redirect(safeNext(form.get("next")));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

function signInErrorMessage(error: AuthError | null): string {
  if (isAuthApiError(error) && error.code === "invalid_credentials") return "Email or password is incorrect.";
  if (isAuthRetryableFetchError(error) || (error && !error.status)) {
    return "Can't reach the sign-in service. Check your connection and try again.";
  }
  if (isAuthApiError(error) && error.status === 429) return "Too many attempts. Wait a minute and try again.";
  return "Sign in failed. Try again, and tell your admin if it keeps happening.";
}
