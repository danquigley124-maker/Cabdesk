import AsyncStorage from "@react-native-async-storage/async-storage";
import { addFix, type Fix } from "@cabdesk/shared";

/**
 * The live meter's distance, kept on the phone while a trip is on. The location
 * task adds each fix; the job screen reads it. It's only a display: the final
 * fare is worked out by the server from the GPS trail it stored.
 */
export type MeterState = { bookingId: string; km: number; last: Fix | null };

const KEY = "cabdesk.meter.v1";

export async function readMeter(): Promise<MeterState | null> {
  try { return JSON.parse((await AsyncStorage.getItem(KEY)) ?? "null") as MeterState | null; } catch { return null; }
}

/** Start measuring a trip, unless this trip's meter is already running. */
export async function ensureMeter(bookingId: string): Promise<MeterState> {
  const cur = await readMeter();
  if (cur?.bookingId === bookingId) return cur;
  const fresh: MeterState = { bookingId, km: 0, last: null };
  await AsyncStorage.setItem(KEY, JSON.stringify(fresh));
  return fresh;
}

export async function clearMeter() { await AsyncStorage.removeItem(KEY); }

/** Add a fix to the running meter, if there is one. */
export async function recordMeterFix(fix: Fix) {
  const cur = await readMeter();
  if (!cur) return;
  const { totalKm, last } = addFix(cur.km, cur.last, fix);
  await AsyncStorage.setItem(KEY, JSON.stringify({ ...cur, km: totalKm, last }));
}
