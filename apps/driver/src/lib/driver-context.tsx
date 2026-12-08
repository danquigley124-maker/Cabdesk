import { createContext, use, type ReactNode } from "react";
import type { useDriver } from "./use-driver";

type Ctx = ReturnType<typeof useDriver> & { userId: string; pendingActions: number; flushOutbox: () => Promise<void> };
const DriverContext = createContext<Ctx | null>(null);

export function DriverProvider({ value, children }: { value: Ctx; children: ReactNode }) {
  return <DriverContext value={value}>{children}</DriverContext>;
}

export function useDriverContext(): Ctx {
  const ctx = use(DriverContext);
  if (!ctx) throw new Error("useDriverContext must be inside DriverProvider");
  return ctx;
}
