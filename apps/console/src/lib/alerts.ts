export interface UnallocatedJob { id: string; number: number; pickup_address: string }

/** Jobs that need a driver now but did not at the last check: these get a toast and a chime. */
export function newArrivals(previous: ReadonlySet<string> | null, current: UnallocatedJob[]): UnallocatedJob[] {
  if (previous === null) return [];   // first load: what is already waiting is shown, not announced
  return current.filter((j) => !previous.has(j.id));
}

/** Sidebar wording. */
export function alertLabel(count: number): string {
  return count === 1 ? "1 job needs a driver" : `${count} jobs need a driver`;
}
