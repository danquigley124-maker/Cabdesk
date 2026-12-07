import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";

/** Settings are admin-only (RLS also blocks dispatchers from writing them). */
export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const { profile } = await requireStaff();
  if (profile.role !== "admin") redirect("/");
  return children;
}
