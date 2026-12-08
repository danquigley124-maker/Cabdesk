import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { BookingStatus } from "@cabdesk/shared";
import { Card, colors, text } from "../../components/ui";
import { useAccount } from "../../lib/account";
import { supabase } from "../../lib/supabase";
import { ACTIVE_STATUSES, tripHeadline, whenLabel } from "../../lib/trip";

type ActiveTrip = { id: string; number: number; status: BookingStatus; pickup_address: string; dropoff_address: string | null; pickup_time: string | null };

export default function Home() {
  const account = useAccount();
  const [trips, setTrips] = useState<ActiveTrip[]>([]);
  const [now, setNow] = useState(() => new Date());

  // Reload whenever the screen comes back into view (after booking, cancelling, a finished trip).
  useFocusEffect(useCallback(() => {
    let live = true;
    void supabase.from("bookings").select("id, number, status, pickup_address, dropoff_address, pickup_time")
      .eq("passenger_id", account.userId).in("status", [...ACTIVE_STATUSES])
      .order("pickup_time", { ascending: true, nullsFirst: true })
      .returns<ActiveTrip[]>()
      .then(({ data }) => { if (live && data) { setTrips(data); setNow(new Date()); } });
    return () => { live = false; };
  }, [account.userId]));

  const first = account.name?.split(" ")[0];
  return (
    <SafeAreaView style={{ flex: 1 }} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.head}>
          <Text style={text.h1}>Hi {first}</Text>
          <Link href="/account" accessibilityRole="button" style={styles.headLink}>Account</Link>
        </View>

        <Pressable onPress={() => router.push("/book")} accessibilityRole="button" style={({ pressed }) => [styles.where, pressed && { opacity: 0.9 }]}>
          <Text style={styles.whereText}>Where to?</Text>
          <Text style={styles.whereArrow}>›</Text>
        </Pressable>

        {account.savedPlaces.length > 0 && (
          <View style={styles.chips}>
            {account.savedPlaces.map((p) => (
              <Pressable key={p.label} onPress={() => router.push({ pathname: "/book", params: { to: p.label } })}
                accessibilityRole="button" accessibilityLabel={`Go to ${p.label}`} style={styles.chip}>
                <Text style={styles.chipText}>★ {p.label}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {trips.map((t) => {
          const h = tripHeadline(t.status, !!t.pickup_time);
          return (
            <Pressable key={t.id} onPress={() => router.push({ pathname: "/trip/[id]", params: { id: t.id } })} accessibilityRole="button">
              <Card style={{ borderColor: colors.ink }}>
                <Text style={text.label}>{whenLabel(t.pickup_time, now)}</Text>
                <Text style={text.h2}>{h.title}</Text>
                <Text style={text.muted} numberOfLines={1}>{t.pickup_address}{t.dropoff_address ? ` → ${t.dropoff_address}` : ""}</Text>
                <Text style={styles.open}>View trip ›</Text>
              </Card>
            </Pressable>
          );
        })}

        <Link href="/history" style={styles.footerLink}>Your trips</Link>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 16, maxWidth: 560, width: "100%", alignSelf: "center" },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  headLink: { color: colors.ink, fontSize: 15, fontWeight: "600" },
  where: { flexDirection: "row", alignItems: "center", backgroundColor: colors.ink, borderRadius: 14, paddingHorizontal: 20, paddingVertical: 22 },
  whereText: { flex: 1, color: "#fff", fontSize: 22, fontWeight: "700" },
  whereArrow: { color: "#fff", fontSize: 30 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  chipText: { color: colors.ink, fontWeight: "600" },
  open: { color: colors.ink, fontWeight: "600" },
  footerLink: { color: colors.ink, fontSize: 16, fontWeight: "600", textAlign: "center", paddingVertical: 12 },
});
