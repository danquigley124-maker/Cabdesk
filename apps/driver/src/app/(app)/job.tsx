import { router } from "expo-router";
import { useState } from "react";
import { Alert, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BOOKING_STATUS_LABELS, formatMoney, NEXT_DRIVER_STEP, type Stop } from "@cabdesk/shared";
import { Banner, Button, Card, colors, text } from "../../components/ui";
import { useDriverContext } from "../../lib/driver-context";
import { runJobAction } from "../../lib/job-actions";
import { navigationUrl, type NavApp } from "../../lib/policy";

const NAV_APPS: { app: NavApp; label: string }[] = [
  { app: "google", label: "Google Maps" },
  ...(Platform.OS === "ios" ? [{ app: "apple" as const, label: "Apple Maps" }] : []),
  { app: "waze", label: "Waze" },
];

// The shift screen sits under this one: go back to it rather than stacking a new copy.
function backToShift() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

export default function JobScreen() {
  const { state, refresh, flushOutbox } = useDriverContext();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [fareText, setFareText] = useState("");
  const [releasing, setReleasing] = useState(false);
  const [reason, setReason] = useState("");
  const job = state?.job;

  if (!job) {
    return (
      <View style={styles.page}>
        <Text style={text.body}>No current job.</Text>
        <Button title="Back to shift" variant="secondary" onPress={() => backToShift()} />
      </View>
    );
  }

  const stops = (job.stops ?? []) as Stop[];
  const onTrip = job.status === "on_trip";
  const destination = onTrip
    ? (job.dropoff_lat != null && job.dropoff_lng != null ? { lat: job.dropoff_lat, lng: job.dropoff_lng } : null)
    : { lat: job.pickup_lat, lng: job.pickup_lng };
  const next = NEXT_DRIVER_STEP[job.status];
  // Without a drop-off there's no estimate: the driver enters the fare (the meter arrives in build step 7).
  const needsFare = job.fare_estimate == null;

  async function act(item: Parameters<typeof runJobAction>[0], after?: () => void) {
    setBusy(true); setProblem(null); setNotice(null);
    try {
      const r = await runJobAction(item);
      if (r === "queued") setNotice("No signal. Saved, and it'll send as soon as you're back online.");
      after?.();
      await refresh();
      await flushOutbox();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function step() {
    if (!next) return;
    if (next.to === "completed") { setCompleting(true); setFareText(job!.fare_estimate?.toString() ?? ""); return; }
    void act({ kind: "advance", bookingId: job!.id, status: next.to as "driver_arrived" | "on_trip", at: Date.now() });
  }

  function complete() {
    const fare = needsFare ? Number(fareText) : undefined;
    if (needsFare && (!Number.isFinite(fare) || fare! <= 0)) { setProblem("Enter the fare."); return; }
    void act({ kind: "advance", bookingId: job!.id, status: "completed", fare, at: Date.now() }, () => {
      setCompleting(false);
      backToShift();
    });
  }

  function noShow() {
    Alert.alert("Passenger no-show?", "Only after waiting and trying to call them.", [
      { text: "Keep waiting", style: "cancel" },
      { text: "No show", style: "destructive", onPress: () => void act({ kind: "advance", bookingId: job!.id, status: "no_show", at: Date.now() }, () => backToShift()) },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.statusRow}>
        <Text style={text.h2}>Job #{job.number}</Text>
        <Text style={styles.status}>{BOOKING_STATUS_LABELS[job.status]}</Text>
      </View>
      {notice && <Banner text={notice} />}
      {problem && <Banner tone="danger" text={problem} />}

      <Card>
        <Text style={text.label}>Pickup{job.pickup_time ? ` · ${new Date(job.pickup_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</Text>
        <Text style={styles.address}>{job.pickup_address}</Text>
        {stops.map((s, i) => (
          <View key={i}><Text style={text.label}>Stop {i + 1}</Text><Text style={styles.address}>{s.address}</Text></View>
        ))}
        <Text style={text.label}>Drop-off</Text>
        <Text style={styles.address}>{job.dropoff_address ?? "As directed"}</Text>
        {job.notes && <Text style={text.body}>Note: {job.notes}</Text>}
      </Card>

      <Card>
        <Text style={text.label}>Passenger</Text>
        <Text style={text.body}>{job.passenger_name ?? "Passenger"}</Text>
        <Text style={text.muted}>
          {formatMoney(job.fare_estimate)} · {job.payment_method === "cash" ? "Collect cash" : job.payment_method === "card" ? "Card, charged automatically" : "Account"}
        </Text>
        {job.passenger_phone && (
          <Button title="Call passenger" variant="secondary" onPress={() => Linking.openURL(`tel:${job.passenger_phone}`)} />
        )}
      </Card>

      {destination && (
        <View style={styles.navRow}>
          {NAV_APPS.map(({ app, label }) => (
            <Button key={app} title={label} variant="secondary" style={{ flex: 1 }}
              onPress={() => Linking.openURL(navigationUrl(app, destination))}
              accessibilityHint={`Navigate to the ${onTrip ? "drop-off" : "pickup"}`} />
          ))}
        </View>
      )}

      {completing ? (
        <Card>
          <Text style={text.h2}>Complete the trip</Text>
          {needsFare ? (
            <TextInput style={styles.input} keyboardType="decimal-pad" placeholder="Fare, e.g. 14.50" value={fareText}
              onChangeText={setFareText} accessibilityLabel="Fare" autoFocus />
          ) : (
            <Text style={styles.fare}>{formatMoney(job.fare_estimate)}</Text>
          )}
          <Text style={text.muted}>
            {job.payment_method === "cash" ? "Collect this in cash." : "The passenger’s card will be charged."} Fare changes need the office’s approval.
          </Text>
          <Button title="Complete" variant="success" large onPress={complete} busy={busy} />
          <Button title="Back" variant="secondary" onPress={() => setCompleting(false)} />
        </Card>
      ) : next && (
        <Button title={next.label} large onPress={step} busy={busy} variant={next.to === "completed" ? "success" : "primary"} />
      )}

      {job.status === "driver_arrived" && <Button title="Passenger didn't show" variant="secondary" onPress={noShow} disabled={busy} />}

      {(job.status === "accepted" || job.status === "driver_arrived") && (
        releasing ? (
          <Card>
            <Text style={text.h2}>Hand the job back</Text>
            <TextInput style={styles.input} placeholder="Reason, e.g. breakdown" value={reason} onChangeText={setReason}
              accessibilityLabel="Reason" autoFocus maxLength={200} />
            <Button title="Hand back to dispatch" variant="danger" disabled={!reason.trim()} busy={busy}
              onPress={() => act({ kind: "release", bookingId: job.id, reason: reason.trim(), at: Date.now() }, () => backToShift())} />
            <Button title="Keep the job" variant="secondary" onPress={() => setReleasing(false)} />
          </Card>
        ) : (
          <Button title="Can't do this job" variant="danger" onPress={() => setReleasing(true)} disabled={busy} />
        )
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 14 },
  statusRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  status: { color: colors.busy, fontWeight: "700", fontSize: 15 },
  address: { fontSize: 18, fontWeight: "600", color: colors.ink, marginBottom: 6 },
  navRow: { flexDirection: "row", gap: 8 },
  input: { borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, padding: 14, fontSize: 18, backgroundColor: "#fff" },
  fare: { fontSize: 32, fontWeight: "800", color: colors.ink },
});
