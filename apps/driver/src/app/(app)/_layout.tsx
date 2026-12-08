import * as Location from "expo-location";
import { Stack } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { OfferSheet } from "../../components/offer-sheet";
import { colors } from "../../components/ui";
import { DriverProvider } from "../../lib/driver-context";
import { outbox } from "../../lib/job-actions";
import { startTracking, stopTracking } from "../../lib/location-task";
import { supabase } from "../../lib/supabase";
import { useDriver, useSession } from "../../lib/use-driver";

export default function AppLayout() {
  const { session } = useSession();
  const userId = session?.user.id;
  if (!userId) return null; // the root guard is about to show the login screen
  return <SignedIn userId={userId} />;
}

function SignedIn({ userId }: { userId: string }) {
  const driver = useDriver(userId);
  const [pendingActions, setPendingActions] = useState(0);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const status = driver.state?.status;
  const onJob = !!driver.state?.job;

  // Location tracking follows the shift: off when offline, faster on a job.
  useEffect(() => {
    if (!status) return;
    (status === "offline" ? stopTracking() : startTracking(onJob)).catch((e) => console.warn("tracking", e));
  }, [status, onJob]);

  // Last known position, for "km to pickup" on offers.
  useEffect(() => {
    if (status && status !== "offline") {
      // No cached fix yet (fresh boot, web): ask for a quick low-accuracy one.
      void Location.getLastKnownPositionAsync()
        .then((p) => p ?? Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }))
        .then((p) => setPosition({ lat: p.coords.latitude, lng: p.coords.longitude }))
        .catch(() => {});
    }
  }, [status, driver.state?.offer?.id]);

  const flushOutbox = useCallback(async () => {
    if ((await outbox.size()) > 0) {
      await outbox.flush();
      await driver.refresh();
    }
    setPendingActions(await outbox.size());
  }, [driver]);

  // Retry queued job actions every 15 s and whenever the app returns to the foreground.
  useEffect(() => {
    // flushOutbox() only sets state after awaiting storage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void flushOutbox();
    const t = setInterval(() => void flushOutbox(), 15_000);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") void flushOutbox(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [flushOutbox]);

  const respond = async (accept: boolean) => {
    const offer = driver.state?.offer;
    if (!offer) return;
    const { data, error } = await supabase.rpc("respond_to_offer", { p_offer: offer.id, p_accept: accept });
    await driver.refresh();
    if (error) throw new Error(error.message);
    if (accept && data === "expired") throw new Error("Too late: that offer expired.");
  };

  return (
    <DriverProvider value={{ ...driver, userId, pendingActions, flushOutbox }}>
      <Stack screenOptions={{ headerTintColor: colors.ink, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="index" options={{ title: "Shift" }} />
        <Stack.Screen name="job" options={{ title: "Current job" }} />
        <Stack.Screen name="earnings" options={{ title: "Earnings" }} />
      </Stack>
      {driver.state?.offer && (
        <OfferSheet key={driver.state.offer.id} offer={driver.state.offer} driverPosition={position} onRespond={respond} />
      )}
    </DriverProvider>
  );
}
