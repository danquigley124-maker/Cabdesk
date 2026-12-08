import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { formatMoney } from "@cabdesk/shared";
import { TripMap } from "../../../components/trip-map";
import { Banner, Button, Card, colors, text } from "../../../components/ui";
import { useAccount } from "../../../lib/account";
import { supabase } from "../../../lib/supabase";
import { canCancel, etaMinutes, isActive, tripHeadline, VEHICLE_LABELS, whenLabel } from "../../../lib/trip";
import { useTrip, type TripBooking } from "../../../lib/use-trip";

export default function Trip() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { booking, driver, car, error, refresh } = useTrip(id);
  const account = useAccount();

  if (!booking) {
    return <View style={styles.center}>{error ? <Banner text={error} tone="danger" /> : <ActivityIndicator />}</View>;
  }
  const now = new Date();
  const h = tripHeadline(booking.status, !!booking.pickup_time);
  const pickup = { lat: booking.pickup_lat, lng: booking.pickup_lng };
  const dropoff = booking.dropoff_lat != null && booking.dropoff_lng != null ? { lat: booking.dropoff_lat, lng: booking.dropoff_lng } : null;
  const eta = booking.status === "accepted" ? etaMinutes(car, pickup) : null;
  const money = (n: number | null) => formatMoney(n, account.currency);

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
      {isActive(booking.status) && <TripMap pickup={pickup} dropoff={dropoff} car={car} />}
      <View style={styles.page}>
        {error && <Banner text={error} />}
        <View>
          <Text style={text.h1} accessibilityRole="header">{h.title}</Text>
          {eta != null && <Text style={styles.eta}>Arriving in about {eta} min</Text>}
          {!!h.detail && <Text style={text.muted}>{h.detail}</Text>}
        </View>

        {driver && isActive(booking.status) && (
          <Card>
            <View style={styles.driverRow}>
              <View style={{ flex: 1 }}>
                <Text style={text.h2}>{driver.name}{driver.rating != null ? `  ★ ${Number(driver.rating).toFixed(1)}` : ""}</Text>
                <Text style={text.muted}>{[driver.colour, driver.make, driver.model].filter(Boolean).join(" ")}</Text>
              </View>
              {driver.plate && <Text style={styles.plate} accessibilityLabel={`Number plate ${driver.plate}`}>{driver.plate}</Text>}
            </View>
          </Card>
        )}

        <Card>
          <Text style={text.label}>{whenLabel(booking.pickup_time, now)} · {VEHICLE_LABELS[booking.vehicle_type]?.name ?? booking.vehicle_type} · #{booking.number}</Text>
          <Text style={text.body}>{booking.pickup_address}</Text>
          {(booking.stops ?? []).map((s, i) => <Text key={i} style={text.muted}>via {s.address}</Text>)}
          {booking.dropoff_address && <Text style={text.body}>→ {booking.dropoff_address}</Text>}
          <Text style={text.muted}>
            {booking.status === "completed" && booking.fare_final != null
              ? `Fare ${money(booking.fare_final)} · ${booking.payment_method === "cash" ? "paid in cash" : booking.payment_method}`
              : `Estimate ${money(booking.fare_estimate)} · ${booking.payment_method === "cash" ? "cash to the driver" : booking.payment_method}`}
          </Text>
          {booking.status === "cancelled" && booking.cancellation_fee != null && (
            <Text style={text.muted}>Cancellation fee {money(booking.cancellation_fee)}</Text>
          )}
        </Card>

        {canCancel(booking.status) && <CancelTrip bookingId={booking.id} money={money} onDone={refresh} />}
        {booking.status === "completed" && <RateTrip booking={booking} onDone={refresh} />}

        {!isActive(booking.status) && (
          <View style={{ gap: 10 }}>
            <Button title="Book this trip again" variant="secondary"
              onPress={() => router.push({ pathname: "/book", params: { rebook: booking.id } })} />
            {booking.dropoff_address && (
              <Button title="Book the way back" variant="secondary"
                onPress={() => router.push({ pathname: "/book", params: { rebook: booking.id, reverse: "1" } })} />
            )}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

/** Cancel, showing the fee first if one applies. An inline confirm, which also works on the web page. */
function CancelTrip({ bookingId, money, onDone }: { bookingId: string; money: (n: number) => string; onDone(): Promise<void> }) {
  const [fee, setFee] = useState<number | null>(null);
  const [step, setStep] = useState<"idle" | "confirm">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async () => {
    setBusy(true); setError(null);
    const { data, error } = await supabase.rpc("passenger_cancel_quote", { p_booking: bookingId });
    setBusy(false);
    if (error) { setError("Couldn't reach CabDesk. Try again."); return; }
    setFee(Number(data ?? 0));
    setStep("confirm");
  };
  const cancel = async () => {
    setBusy(true); setError(null);
    const { error } = await supabase.rpc("passenger_cancel_booking", { p_booking: bookingId, p_reason: null });
    setBusy(false);
    if (error) { setError("Couldn't cancel. Try again."); return; }
    await onDone();
  };

  if (step === "idle") return <Button title="Cancel trip" variant="danger" onPress={ask} busy={busy} />;
  return (
    <Card style={{ borderColor: "#fca5a5" }}>
      <Text style={text.h2}>Cancel this trip?</Text>
      <Text style={text.body}>{fee ? `Your driver is already on the way, so there is a ${money(fee)} cancellation fee.` : "It's free to cancel now."}</Text>
      {error && <Banner text={error} tone="danger" />}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Keep my trip" variant="secondary" onPress={() => setStep("idle")} style={{ flex: 1 }} />
        <Button title={fee ? `Cancel (${money(fee)})` : "Cancel trip"} variant="danger" onPress={cancel} busy={busy} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function RateTrip({ booking, onDone }: { booking: TripBooking; onDone(): Promise<void> }) {
  const [stars, setStars] = useState(booking.rating ?? 0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rated = booking.rating != null;

  const send = async () => {
    setBusy(true); setError(null);
    const { error } = await supabase.rpc("passenger_rate_booking", { p_booking: booking.id, p_rating: stars, p_comment: comment.trim() || null });
    setBusy(false);
    if (error) { setError("Couldn't send your rating. Try again."); return; }
    await onDone();
  };

  return (
    <Card>
      <Text style={text.h2}>{rated ? "Thanks for your rating" : "How was your trip?"}</Text>
      <View style={styles.stars} accessibilityRole="adjustable" accessibilityLabel={`Rating ${stars} of 5`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => setStars(n)} disabled={rated} accessibilityRole="button" accessibilityLabel={`${n} star${n > 1 ? "s" : ""}`} hitSlop={6}>
            <Text style={[styles.star, n <= stars && { color: "#f59e0b" }]}>★</Text>
          </Pressable>
        ))}
      </View>
      {!rated && stars > 0 && (
        <>
          <TextInput value={comment} onChangeText={setComment} placeholder={stars <= 3 ? "What could be better?" : "Anything to add? (optional)"}
            style={styles.comment} maxLength={500} multiline accessibilityLabel="Comment" />
          {error && <Banner text={error} tone="danger" />}
          <Button title="Send rating" onPress={send} busy={busy} />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  page: { padding: 16, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" },
  eta: { fontSize: 18, fontWeight: "600", color: colors.busy, marginTop: 2 },
  driverRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  plate: { fontSize: 18, fontWeight: "800", letterSpacing: 1, backgroundColor: "#fde047", color: colors.ink, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, overflow: "hidden" },
  stars: { flexDirection: "row", gap: 6 },
  star: { fontSize: 36, color: colors.line },
  comment: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, fontSize: 16, minHeight: 60, textAlignVertical: "top" },
});
