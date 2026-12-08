import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { recordMeterFix } from "./meter";
import { locationIntervals } from "./policy";
import { supabase } from "./supabase";

export const LOCATION_TASK = "cabdesk-driver-location";

/**
 * Runs in the background (and with the app closed on Android, via a foreground
 * service). Must be defined at module scope, so this file is imported from the
 * root layout. Sends only the newest fix of each batch: older ones are stale.
 */
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const fix = data.locations.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  // Every fix counts for the meter, in time order; only the newest is sent.
  for (const l of [...data.locations].sort((a, b) => a.timestamp - b.timestamp)) {
    await recordMeterFix({ lat: l.coords.latitude, lng: l.coords.longitude, accuracy: l.coords.accuracy, at: l.timestamp });
  }
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return; // signed out: nothing to report
  await supabase.rpc("driver_update_location", {
    p_lat: fix.coords.latitude,
    p_lng: fix.coords.longitude,
    p_heading: fix.coords.heading != null && fix.coords.heading >= 0 ? fix.coords.heading : null,
    p_speed: fix.coords.speed != null && fix.coords.speed >= 0 ? fix.coords.speed : null,
    p_recorded_at: new Date(fix.timestamp).toISOString(),
  });
  // A failed send is fine to drop: the next fix replaces it within seconds.
});

export type PermissionResult = "granted" | "foreground-only" | "denied";

export async function requestLocationPermission(): Promise<PermissionResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== "granted") return "denied";
  try {
    const bg = await Location.requestBackgroundPermissionsAsync();
    return bg.status === "granted" ? "granted" : "foreground-only";
  } catch {
    return "foreground-only"; // not supported here (e.g. web): carry on with foreground updates
  }
}

/** Start (or restart with new intervals) background location updates. */
export async function startTracking(onJob: boolean) {
  const { timeIntervalMs, distanceM } = locationIntervals(onJob);
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: onJob ? Location.Accuracy.BestForNavigation : Location.Accuracy.High,
    timeInterval: timeIntervalMs,
    distanceInterval: distanceM,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: onJob ? "CabDesk: on a job" : "CabDesk: online",
      notificationBody: "Sharing your location with dispatch while you're on shift.",
      notificationColor: "#0f172a",
      killServiceOnDestroy: false,
    },
  });
}

export async function stopTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
}
