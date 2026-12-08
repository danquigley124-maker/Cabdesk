import Link from "next/link";
import { Suspense } from "react";
import { DispatchAlerts } from "@/components/dispatch-alerts";
import { NavLink } from "@/components/nav-link";
import { requireStaff } from "@/lib/auth";
import { signOut } from "../login/actions";

const NAV = [
  { href: "/", label: "Live map" },
  { href: "/jobs", label: "Jobs" },
  { href: "/drivers", label: "Drivers" },
  { href: "/reports", label: "Reports" },
];

/**
 * The frame is static and prerenders; everything that depends on who is signed
 * in streams in behind <Suspense> (required with Cache Components).
 */
export default function ConsoleLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex h-screen">
      <aside className="flex w-52 shrink-0 flex-col bg-slate-900 px-3 py-4">
        <div className="px-3 pb-6">
          <div className="text-lg font-semibold text-white">CabDesk</div>
          <Suspense fallback={<div className="h-4" />}>
            <OperatorName />
          </Suspense>
        </div>
        <nav className="flex-1 space-y-1" aria-label="Console">
          {/* The active-page highlight reads the URL, so it needs a boundary on dynamic routes. */}
          <Suspense fallback={NAV.map((n) => (
            <Link key={n.href} href={n.href} className="block rounded-md px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white">
              {n.label}
            </Link>
          ))}>
            {NAV.map((n) => <NavLink key={n.href} href={n.href}>{n.label}</NavLink>)}
          </Suspense>
          <Suspense>
            <AdminNav />
          </Suspense>
          <Suspense>
            <Alerts />
          </Suspense>
        </nav>
        <Suspense fallback={<div className="h-20 border-t border-slate-800" />}>
          <UserBox />
        </Suspense>
      </aside>
      <main className="min-w-0 flex-1">
        <Suspense fallback={<p className="p-8 text-slate-500">Loading…</p>}>{children}</Suspense>
      </main>
    </div>
  );
}

async function OperatorName() {
  const { operator } = await requireStaff();
  return <div className="truncate text-xs text-slate-400">{operator.name}</div>;
}

async function Alerts() {
  const { operator } = await requireStaff();
  return <DispatchAlerts operatorId={operator.id} />;
}

async function AdminNav() {
  const { profile } = await requireStaff();
  return profile.role === "admin" ? <NavLink href="/settings">Settings</NavLink> : null;
}

async function UserBox() {
  const { profile } = await requireStaff();
  return (
    <div className="border-t border-slate-800 px-3 pt-4">
      <div className="truncate text-sm text-white">{profile.name ?? profile.email}</div>
      <div className="text-xs capitalize text-slate-400">{profile.role}</div>
      <form action={signOut}>
        <button type="submit" className="mt-3 text-sm text-slate-300 hover:text-white">Sign out</button>
      </form>
    </div>
  );
}
