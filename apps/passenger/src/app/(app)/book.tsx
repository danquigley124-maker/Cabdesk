import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { formatMoney } from "@cabdesk/shared";
import { PlaceSearch } from "../../components/place-search";
import { Banner, Button, Card, colors, text } from "../../components/ui";
import { useAccount } from "../../lib/account";
import { supabase } from "../../lib/supabase";
import {
  emptyDraft, rebookDraft, timeSlots, VEHICLE_LABELS, whenLabel, type BookingDraft, type Place,
} from "../../lib/trip";

type Quote = { vehicle_type: string; tariff_name: string; fare: number; distance_km: number; duration_min: number };
type Editing = { field: "pickup" | "dropoff" } | { field: "stop"; index: number } | null;

const MAX_STOPS = 3;

export default function Book() {
  const account = useAccount();
  const params = useLocalSearchParams<{ rebook?: string; reverse?: string; to?: string }>();
  const [draft, setDraft] = useState<BookingDraft>(() => {
    const to = account.savedPlaces.find((p) => p.label === params.to);
    return to ? { ...emptyDraft(), dropoff: { address: to.address, lat: to.lat, lng: to.lng } } : emptyDraft();
  });
  const [editing, setEditing] = useState<Editing>(() => (params.rebook || params.to ? null : { field: "dropoff" }));
  const [later, setLater] = useState(false);
  const [quotes, setQuotes] = useState<{ key: string; list: Quote[] } | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<string | null>(null);   // one per booking attempt: a retried tap books once

  // "Book again" from a past trip.
  useEffect(() => {
    if (!params.rebook) return;
    void supabase.from("bookings").select("pickup_address, pickup_lat, pickup_lng, dropoff_address, dropoff_lat, dropoff_lng, stops, vehicle_type, notes")
      .eq("id", params.rebook).single()
      .then(({ data }) => { if (data) setDraft(rebookDraft(data, params.reverse === "1")); });
  }, [params.rebook, params.reverse]);

  const update = (patch: Partial<BookingDraft>) => {
    clientRef.current = null;
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  // Prices for each car once both ends are known, worked out by the server.
  const points = draft.pickup && draft.dropoff ? [draft.pickup, ...draft.stops, draft.dropoff] : null;
  // The pickup time matters: night and other time-based surcharges apply then.
  const quoteAt = later && draft.pickupTime ? draft.pickupTime.toISOString() : "";
  const quoteKey = points ? points.map((p) => `${p.lat},${p.lng}`).join("|") + "@" + quoteAt : "";
  useEffect(() => {
    if (!quoteKey) return;
    let live = true;
    const [route, at] = quoteKey.split("@");
    const pts = route.split("|").map((s) => { const [lat, lng] = s.split(",").map(Number); return { lat, lng }; });
    void supabase.rpc("quote_fares", { p_points: pts, p_pickup_time: at || null }).then(({ data, error }) => {
      if (!live) return;
      if (error) { setQuoteError("Couldn't get prices. Check your connection."); return; }
      setQuoteError(null);
      setQuotes({ key: quoteKey, list: [...((data as Quote[]) ?? [])].sort((a, b) => a.fare - b.fare) });
    });
    return () => { live = false; };
  }, [quoteKey]);
  const options = quotes?.key === quoteKey ? quotes.list : null;
  const chosen = options?.find((q) => q.vehicle_type === draft.vehicleType) ?? null;

  const pick = (place: Place) => {
    if (!editing) return;
    if (editing.field === "stop") {
      const stops = [...draft.stops];
      stops[editing.index] = place;
      update({ stops });
    } else {
      update({ [editing.field]: place });
    }
    // Natural order: after the destination, ask where from if we still don't know.
    setEditing(editing.field === "dropoff" && !draft.pickup ? { field: "pickup" } : null);
  };

  const confirm = async () => {
    if (!draft.pickup || !draft.dropoff || !chosen) return;
    setBusy(true); setError(null);
    clientRef.current ??= Crypto.randomUUID();
    try {
      const { data, error } = await supabase.rpc("passenger_create_booking", {
        p_client_ref: clientRef.current,
        p_pickup: draft.pickup, p_dropoff: draft.dropoff, p_stops: draft.stops,
        p_vehicle_type: draft.vehicleType,
        p_pickup_time: later && draft.pickupTime ? draft.pickupTime.toISOString() : null,
        p_payment_method: "cash",
        p_notes: draft.notes.trim() || null,
      });
      if (error) { setError(bookingError(error.message)); return; }
      router.replace({ pathname: "/trip/[id]", params: { id: data as string } });
    } catch {
      setError("No connection. Your booking wasn't sent; try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Card>
          <PlaceRow label="Pickup" place={draft.pickup} placeholder="Where should we pick you up?" onPress={() => setEditing({ field: "pickup" })} />
          {draft.stops.map((s, i) => (
            <View key={i} style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <PlaceRow label={`Stop ${i + 1}`} place={s} placeholder="" onPress={() => setEditing({ field: "stop", index: i })} />
              </View>
              <Pressable onPress={() => update({ stops: draft.stops.filter((_, j) => j !== i) })} accessibilityRole="button"
                accessibilityLabel={`Remove stop ${i + 1}`} hitSlop={10}>
                <Text style={styles.remove}>×</Text>
              </Pressable>
            </View>
          ))}
          <PlaceRow label="Drop-off" place={draft.dropoff} placeholder="Where to?" onPress={() => setEditing({ field: "dropoff" })} />
          {draft.stops.length < MAX_STOPS && draft.pickup && draft.dropoff && (
            <Pressable onPress={() => setEditing({ field: "stop", index: draft.stops.length })} accessibilityRole="button">
              <Text style={styles.add}>+ Add a stop</Text>
            </Pressable>
          )}
        </Card>

        <Card>
          <Text style={text.label}>When</Text>
          <View style={styles.segment}>
            <Segment on={!later} label="Now" onPress={() => { setLater(false); update({ pickupTime: null }); }} />
            <Segment on={later} label={later && draft.pickupTime ? whenLabel(draft.pickupTime.toISOString(), new Date()) : "Later"}
              onPress={() => setLater(true)} />
          </View>
          {later && <SlotPicker value={draft.pickupTime} onChange={(at) => update({ pickupTime: at })} />}
        </Card>

        {points && (
          <Card>
            <Text style={text.label}>Car</Text>
            {quoteError && <Banner text={quoteError} tone="danger" />}
            {!options && !quoteError && <ActivityIndicator />}
            {options?.map((q) => {
              const v = VEHICLE_LABELS[q.vehicle_type] ?? { name: q.tariff_name, seats: "" };
              const on = q.vehicle_type === draft.vehicleType;
              return (
                <Pressable key={q.vehicle_type} onPress={() => update({ vehicleType: q.vehicle_type })} accessibilityRole="radio"
                  accessibilityState={{ checked: on }} style={[styles.car, on && styles.carOn]}>
                  <View style={{ flex: 1 }}>
                    <Text style={text.h2}>{v.name}</Text>
                    <Text style={text.muted}>{v.seats}</Text>
                  </View>
                  <Text style={text.h2}>{formatMoney(q.fare, account.currency)}</Text>
                </Pressable>
              );
            })}
            {options?.length === 0 && <Text style={text.muted}>No cars available. Please call us.</Text>}
            {chosen && (
              <Text style={text.muted}>
                About {chosen.distance_km.toFixed(1)} km, {Math.round(chosen.duration_min)} min. The fare is an estimate;
                the driver&rsquo;s meter sets the final price.
              </Text>
            )}
          </Card>
        )}

        <Card>
          <Text style={text.label}>Note for the driver</Text>
          <TextInput value={draft.notes} onChangeText={(notes) => update({ notes })} placeholder="e.g. Flat 3, ring the bell"
            style={styles.notes} maxLength={500} multiline accessibilityLabel="Note for the driver" />
          <Text style={text.label}>Payment</Text>
          <Text style={text.body}>Cash to the driver</Text>
        </Card>

        {error && <Banner text={error} tone="danger" />}
        <Button large title={chosen ? `Book ${VEHICLE_LABELS[chosen.vehicle_type]?.name ?? chosen.tariff_name} · ${formatMoney(chosen.fare, account.currency)}` : "Book"}
          onPress={confirm} busy={busy} disabled={!chosen || (later && !draft.pickupTime)} />
      </ScrollView>

      <Modal visible={!!editing} animationType="slide" onRequestClose={() => setEditing(null)}>
        {editing && (
          <PlaceSearch
            key={editing.field === "stop" ? `stop-${editing.index}` : editing.field}
            title={editing.field === "pickup" ? "Pickup" : editing.field === "dropoff" ? "Where to?" : "Add a stop"}
            saved={account.savedPlaces} currentLocation={editing.field === "pickup"}
            onPick={pick} onClose={() => setEditing(null)} />
        )}
      </Modal>
    </>
  );
}

function bookingError(message: string): string {
  if (/2 cars on the way/.test(message)) return "You already have 2 cars on the way. Cancel one to book another.";
  if (/next 30 days/.test(message)) return "Pick a time in the next 30 days.";
  if (/not available/.test(message)) return "That car type isn't available. Choose another.";
  return "Couldn't book. Please try again.";
}

function PlaceRow({ label, place, placeholder, onPress }: { label: string; place: Place | null; placeholder: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${place?.address ?? placeholder}`} style={styles.placeRow}>
      <Text style={text.label}>{label}</Text>
      <Text style={[text.body, !place && { color: colors.muted }]} numberOfLines={2}>{place?.address ?? placeholder}</Text>
    </Pressable>
  );
}

function Segment({ on, label, onPress }: { on: boolean; label: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.seg, on && styles.segOn]}>
      <Text style={[styles.segText, on && { color: "#fff" }]}>{label}</Text>
    </Pressable>
  );
}

function SlotPicker({ value, onChange }: { value: Date | null; onChange(at: Date): void }) {
  const [slots] = useState(() => timeSlots(new Date()));
  const days = [...new Set(slots.map((s) => s.day))];
  const [day, setDay] = useState(days[0]!);
  return (
    <View style={{ gap: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {days.map((d) => <Chip key={d} label={d} on={d === day} onPress={() => setDay(d)} />)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {slots.filter((s) => s.day === day).map((s) => (
          <Chip key={s.at.toISOString()} label={s.time} on={value?.getTime() === s.at.getTime()} onPress={() => onChange(s.at)} />
        ))}
      </ScrollView>
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.segOn]}>
      <Text style={[styles.segText, on && { color: "#fff" }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" },
  placeRow: { paddingVertical: 6, gap: 2 },
  remove: { fontSize: 24, color: colors.muted, paddingHorizontal: 8 },
  add: { color: colors.ink, fontWeight: "600", paddingVertical: 4 },
  segment: { flexDirection: "row", gap: 8 },
  seg: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  segOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  segText: { fontWeight: "600", color: colors.ink },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  car: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 14 },
  carOn: { borderColor: colors.ink, borderWidth: 2 },
  notes: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, fontSize: 16, minHeight: 60, textAlignVertical: "top" },
});
