import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · CabDesk" };

const ERRORS: Record<string, string> = {
  "not-staff": "This console is for dispatchers and admins. Drivers and passengers use the apps.",
};

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-2xl font-semibold text-slate-900">CabDesk</h1>
        <p className="mb-6 mt-1 text-sm text-slate-500">Dispatch console sign in</p>
        <Suspense fallback={<LoginForm next="/" initialError={null} />}>
          <LoginFormWithParams searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function LoginFormWithParams({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : "/";
  const error = typeof params.error === "string" ? (ERRORS[params.error] ?? null) : null;
  return <LoginForm next={next} initialError={error} />;
}
