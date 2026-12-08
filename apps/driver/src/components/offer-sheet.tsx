import { useAudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatMoney, haversineKm } from "@cabdesk/shared";
import { offerSecondsLeft } from "../lib/policy";
import type { DriverState } from "../lib/use-driver";
import { Banner, Button, colors, text } from "./ui";

type Props = {
  offer: NonNullable<DriverState["offer"]>;
  driverPosition: { lat: number; lng: number } | null;
  onRespond: (accept: boolean) => Promise<void>;
};

/** Full-screen job offer with a countdown (spec section 6). */
export function OfferSheet({ offer, driverPosition, onRespond }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chime = useAudioPlayer(require("../../assets/sounds/offer.wav"));

  useEffect(() => {
    chime.play();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
    // Once per offer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer.id]);

  const left = offerSecondsLeft(offer.expires_at, now);
  const b = offer.booking;
  const toPickup = b && driverPosition ? haversineKm(driverPosition, { lat: b.pickup_lat, lng: b.pickup_lng }) : null;
  const tripKm = b?.dropoff_lat != null && b.dropoff_lng != null
    ? haversineKm({ lat: b.pickup_lat, lng: b.pickup_lng }, { lat: b.dropoff_lat, lng: b.dropoff_lng }) * 1.3 : null;

  const respond = async (accept: boolean) => {
    setBusy(accept ? "accept" : "decline"); setError(null);
    try { await onRespond(accept); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => respond(false)}>
      <SafeAreaView style={styles.wrap}>
        <View style={styles.header}>
          <Text style={[text.h1, { color: "#fff" }]}>New job</Text>
          <Text accessibilityLabel={`${left} seconds left`} accessibilityLiveRegion="polite"
            style={[styles.countdown, left <= 5 && { color: "#fca5a5" }]}>{left}s</Text>
        </View>
        {b ? (
          <View style={styles.body}>
            <Text style={text.label}>Pickup{toPickup != null ? ` · ${toPickup.toFixed(1)} km away` : ""}</Text>
            <Text style={styles.address}>{b.pickup_address}</Text>
            <Text style={text.label}>Drop-off{tripKm != null ? ` · about ${tripKm.toFixed(1)} km trip` : ""}</Text>
            <Text style={styles.address}>{b.dropoff_address ?? "As directed"}</Text>
            <View style={styles.row}>
              <View><Text style={text.label}>Fare</Text><Text style={styles.big}>{formatMoney(b.fare_estimate)}</Text></View>
              <View><Text style={text.label}>Payment</Text><Text style={styles.big}>{b.payment_method === "cash" ? "Cash" : b.payment_method === "card" ? "Card" : "Account"}</Text></View>
              {b.pickup_time && <View><Text style={text.label}>Pickup at</Text>
                <Text style={styles.big}>{new Date(b.pickup_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</Text></View>}
            </View>
            {b.notes && <Text style={text.body}>Note: {b.notes}</Text>}
          </View>
        ) : <View style={styles.body}><Text style={text.body}>Loading job details…</Text></View>}
        {error && <Banner tone="danger" text={error} />}
        <View style={styles.actions}>
          <Button title="Accept" variant="success" large onPress={() => respond(true)} busy={busy === "accept"} disabled={left === 0 || !!busy} />
          <Button title="Decline" variant="secondary" onPress={() => respond(false)} busy={busy === "decline"} disabled={!!busy} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  header: { backgroundColor: colors.offered, padding: 20, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  countdown: { fontSize: 40, fontWeight: "800", color: "#fff", fontVariant: ["tabular-nums"] },
  body: { flex: 1, padding: 20, gap: 8 },
  address: { fontSize: 20, fontWeight: "600", color: colors.ink, marginBottom: 10 },
  row: { flexDirection: "row", gap: 28, marginTop: 6 },
  big: { fontSize: 22, fontWeight: "700", color: colors.ink },
  actions: { padding: 20, gap: 12 },
});
