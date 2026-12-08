import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BOOKING_STATUS_LABELS, formatMoney, NEXT_DRIVER_STEP, type Stop } from "@cabdesk/shared";
import { Banner, Button, Card, colors, text } from "../../components/ui";
import { useDriverContext } from "../../lib/driver-context";
import { runJobAction } from "../../lib/job-actions";
import { clearMeter } from "../../lib/meter";
import { supabase } from "../../lib/supabase";
import { useLiveMeter, type LiveMeter } from "../../lib/use-meter";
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

/** What's left on screen after the driver taps Complete: the fare to collect, and a way to dispute it. */
type Finished = { bookingId: string; number: number; payment: string; meterFare: number | null; queued: boolean };

export default function JobScreen() {
  const [finished, setFinished] = useState<Finished | null>(null);
  if (finished) return <TripDone trip={finished} />;
  return <CurrentJob onFinished={setFinished} />;
}

function CurrentJob({ onFinished }: { onFinished: (f: Finished) => void }) {
  const { state, refresh, flushOutbox } = useDriverContext();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [reason, setReason] = useState("");
  const job = state?.job;
  const meter = useLiveMeter(job?.id ?? "", job?.status === "on_trip");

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

  async function act(item: Parameters<typeof runJobAction>[0], after?: (r: "sent" | "queued") => void) {
    setBusy(true); setProblem(null); setNotice(null);
    try {
      const r = await runJobAction(item);
      if (r === "queued") setNotice("No signal. Saved, and it'll send as soon as you're back online.");
      after?.(r);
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
    if (next.to === "completed") { setCompleting(true); return; }
    void act({ kind: "advance", bookingId: job!.id, status: next.to as "driver_arrived" | "on_trip", at: Date.now() });
  }

  function complete() {
    const j = job!;
    const shown = meter?.fare ?? j.fare_estimate ?? null;
    void act({ kind: "advance", bookingId: j.id, status: "completed", at: Date.now() }, (r) => {
      setCompleting(false);
      void clearMeter();
      onFinished({ bookingId: j.id, number: j.number, payment: j.payment_method, meterFare: shown, queued: r === "queued" });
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

      {meter && <MeterCard meter={meter} />}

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
          <Text style={styles.fare}>{formatMoney(meter?.fare ?? job.fare_estimate)}</Text>
          <Text style={text.muted}>
            The office works out the final fare from the route you drove. You can ask for a change afterwards.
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

function MeterCard({ meter }: { meter: LiveMeter }) {
  const surcharges = meter.ctx.surcharges.map((x) => x.name).join(", ");
  return (
    <Card>
      <Text style={text.label}>Meter</Text>
      <Text style={styles.fare} accessibilityLabel={`Meter ${formatMoney(meter.fare)}`}>{formatMoney(meter.fare)}</Text>
      <Text style={text.muted}>
        {meter.km.toFixed(1)} km · {Math.floor(meter.minutes)} min{meter.waitingMin > 0 ? ` · ${Math.round(meter.waitingMin)} min waiting` : ""} · {meter.ctx.tariff_name}
      </Text>
      {surcharges !== "" && <Text style={text.muted}>Includes {surcharges}</Text>}
    </Card>
  );
}

function TripDone({ trip }: { trip: Finished }) {
  const [fare, setFare] = useState<number | null>(trip.meterFare);
  const [confirmed, setConfirmed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [requested, setRequested] = useState(false);
  const [amount, setAmount] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone?: "danger"; text: string } | null>(null);

  // The server's final fare, once the completion has reached it.
  useEffect(() => {
    if (trip.queued) return;
    let stop = false;
    void supabase.from("bookings").select("fare_final").eq("id", trip.bookingId).maybeSingle().then(({ data }) => {
      if (stop || data?.fare_final == null) return;
      setFare(Number(data.fare_final));
      setConfirmed(true);
    });
    return () => { stop = true; };
  }, [trip]);

  async function request() {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) { setMessage({ tone: "danger", text: "Enter the fare you charged." }); return; }
    if (!why.trim()) { setMessage({ tone: "danger", text: "Say why, e.g. extra stop." }); return; }
    setBusy(true); setMessage(null);
    const { error } = await supabase.rpc("driver_request_fare_adjustment", { p_booking: trip.bookingId, p_fare: value, p_reason: why.trim() });
    setBusy(false);
    if (error) { setMessage({ tone: "danger", text: error.message }); return; }
    setAsking(false); setRequested(true);
    setMessage({ text: "Sent to the office. You'll see the change in your earnings once they approve it." });
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={text.h2}>Job #{trip.number} done</Text>
      {message && <Banner tone={message.tone} text={message.text} />}
      <Card>
        <Text style={text.label}>{trip.payment === "cash" ? "Collect in cash" : trip.payment === "card" ? "Charged to the passenger’s card" : "Charged to the account"}</Text>
        <Text style={styles.fare} accessibilityLabel="Final fare">{formatMoney(fare)}</Text>
        {!confirmed && <Text style={text.muted}>{trip.queued ? "Waiting for signal to confirm the fare." : "Confirming with the office…"}</Text>}
      </Card>
      {asking ? (
        <Card>
          <Text style={text.h2}>Ask for a fare change</Text>
          <TextInput style={styles.input} keyboardType="decimal-pad" placeholder="Fare, e.g. 18.50" value={amount}
            onChangeText={setAmount} accessibilityLabel="New fare" autoFocus />
          <TextInput style={styles.input} placeholder="Reason, e.g. extra stop" value={why} onChangeText={setWhy}
            accessibilityLabel="Reason for the change" maxLength={200} />
          <Button title="Send to the office" busy={busy} onPress={request} />
          <Button title="Cancel" variant="secondary" onPress={() => setAsking(false)} />
        </Card>
      ) : !requested && (
        <Button title="Ask for a fare change" variant="secondary" onPress={() => setAsking(true)} disabled={trip.queued && !confirmed} />
      )}
      <Button title="Back to shift" large onPress={() => backToShift()} />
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
