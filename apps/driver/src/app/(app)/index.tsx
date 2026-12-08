import { useKeepAwake } from "expo-keep-awake";
import { Link, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BOOKING_STATUS_LABELS } from "@cabdesk/shared";
import { Banner, Button, Card, colors, text } from "../../components/ui";
import { useDriverContext } from "../../lib/driver-context";
import { requestLocationPermission, stopTracking } from "../../lib/location-task";
import { supabase } from "../../lib/supabase";

const STATUS = {
  offline: { label: "Offline", color: colors.offline },
  available: { label: "Online · waiting for jobs", color: colors.available },
  offered: { label: "Job offered", color: colors.offered },
  busy: { label: "On a job", color: colors.busy },
} as const;

// Keeps the screen on while mounted; rendered only during an online shift.
function KeepAwakeOnShift() {
  useKeepAwake("shift");
  return null;
}

export default function Shift() {
  const { state, error, live, refresh, pendingActions } = useDriverContext();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [foregroundOnly, setForegroundOnly] = useState(false);
  const online = !!state && state.status !== "offline";

  if (!state) {
    return <View style={styles.page}>{error ? <Banner tone="danger" text={`Couldn't load your shift: ${error}`} /> : <Text style={text.muted}>Loading…</Text>}</View>;
  }

  const vehicle = state.vehicles.find((v) => v.id === state.vehicleId);
  const s = STATUS[state.status];

  async function setStatus(next: "available" | "offline") {
    setBusy(true); setProblem(null);
    try {
      if (next === "available") {
        const perm = await requestLocationPermission();
        if (perm === "denied") {
          setProblem("CabDesk needs your location to send you jobs. Allow it in Settings.");
          return;
        }
        setForegroundOnly(perm === "foreground-only");
      }
      const { error } = await supabase.rpc("driver_set_status", { p_status: next });
      if (error) setProblem(error.message);
      await refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function chooseVehicle(id: string) {
    setProblem(null);
    const { error } = await supabase.rpc("driver_set_vehicle", { p_vehicle: id });
    if (error) setProblem(error.message);
    await refresh();
  }

  async function signOut() {
    if (online) { setProblem("Go offline before signing out."); return; }
    await stopTracking();
    await supabase.auth.signOut();
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {online && <KeepAwakeOnShift />}
      <View style={styles.head}>
        <View>
          <Text style={text.h1}>{state.name ?? "Driver"}</Text>
          <View style={styles.statusRow}>
            <View style={[styles.dot, { backgroundColor: s.color }]} />
            <Text style={text.body}>{s.label}</Text>
          </View>
        </View>
        {!live && <Text style={styles.reconnecting} accessibilityLiveRegion="polite">Reconnecting…</Text>}
      </View>

      {pendingActions > 0 && <Banner text={`${pendingActions} job update${pendingActions > 1 ? "s" : ""} waiting for signal. They'll send automatically.`} />}
      {foregroundOnly && online && <Banner text="Location is set to 'While using the app'. Choose 'Always' in Settings so dispatch can see you when the app is in the background." />}
      {problem && <Banner tone="danger" text={problem} />}

      {state.job && (
        <Pressable onPress={() => router.push("/job")} accessibilityRole="button" accessibilityHint="Opens the current job">
          <Card style={{ borderColor: colors.busy, borderWidth: 2 }}>
            <Text style={text.label}>Current job #{state.job.number} · {BOOKING_STATUS_LABELS[state.job.status]}</Text>
            <Text style={text.h2}>{state.job.pickup_address}</Text>
            <Text style={text.muted}>→ {state.job.dropoff_address ?? "As directed"}</Text>
            <Text style={[text.body, { fontWeight: "600" }]}>Open job ›</Text>
          </Card>
        </Pressable>
      )}

      <Card>
        <Text style={text.label}>Vehicle</Text>
        {state.status === "offline" ? (
          <View style={{ gap: 8 }}>
            {state.vehicles.length === 0 && <Text style={text.muted}>No vehicles set up yet. Ask the office.</Text>}
            {state.vehicles.map((v) => (
              <Pressable key={v.id} onPress={() => chooseVehicle(v.id)} accessibilityRole="radio"
                accessibilityState={{ checked: v.id === state.vehicleId }}
                style={[styles.vehicle, v.id === state.vehicleId && styles.vehicleOn]}>
                <Text style={[text.body, { fontWeight: "600" }]}>{v.plate}</Text>
                <Text style={text.muted}>{[v.colour, v.make, v.model].filter(Boolean).join(" ")} · {v.vehicle_type}</Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <Text style={text.body}>{vehicle ? `${vehicle.plate} · ${[vehicle.colour, vehicle.make, vehicle.model].filter(Boolean).join(" ")}` : "None"}</Text>
        )}
      </Card>

      {state.status === "offline" ? (
        <Button title="Go online" variant="success" large onPress={() => setStatus("available")} busy={busy} disabled={!state.vehicleId}
          accessibilityHint="Starts sharing your location and receiving jobs" />
      ) : state.status === "available" ? (
        <Button title="Go offline" variant="secondary" large onPress={() => setStatus("offline")} busy={busy} />
      ) : null}
      {state.status === "offline" && !state.vehicleId && <Text style={text.muted}>Choose your vehicle to go online.</Text>}

      <View style={styles.links}>
        <Link href="/earnings" style={styles.link}>Earnings</Link>
        <Pressable onPress={() => Linking.openSettings()}><Text style={styles.link}>Location settings</Text></Pressable>
        <Pressable onPress={signOut}><Text style={styles.link}>Sign out</Text></Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 14 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  reconnecting: { color: colors.warn, fontSize: 13 },
  vehicle: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12 },
  vehicleOn: { borderColor: colors.ink, borderWidth: 2, backgroundColor: "#f1f5f9" },
  links: { flexDirection: "row", gap: 20, justifyContent: "center", marginTop: 8 },
  link: { color: colors.ink, fontWeight: "600", fontSize: 15, paddingVertical: 8 },
});
