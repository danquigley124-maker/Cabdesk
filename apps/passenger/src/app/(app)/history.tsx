import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { formatMoney, type BookingStatus } from "@cabdesk/shared";
import { colors, text } from "../../components/ui";
import { useAccount } from "../../lib/account";
import { supabase } from "../../lib/supabase";
import { tripHeadline } from "../../lib/trip";

type Past = {
  id: string; number: number; status: BookingStatus; pickup_address: string; dropoff_address: string | null;
  pickup_time: string | null; created_at: string; fare_final: number | null; fare_estimate: number | null; rating: number | null;
};

export default function History() {
  const account = useAccount();
  const [rows, setRows] = useState<Past[] | null>(null);

  useFocusEffect(useCallback(() => {
    let live = true;
    void supabase.from("bookings")
      .select("id, number, status, pickup_address, dropoff_address, pickup_time, created_at, fare_final, fare_estimate, rating")
      .eq("passenger_id", account.userId).in("status", ["completed", "cancelled", "no_show"])
      .order("created_at", { ascending: false }).limit(50).returns<Past[]>()
      .then(({ data }) => { if (live) setRows(data ?? []); });
    return () => { live = false; };
  }, [account.userId]));

  if (!rows) return <ActivityIndicator style={{ marginTop: 40 }} />;
  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.id}
      contentContainerStyle={styles.list}
      ListEmptyComponent={<Text style={[text.muted, { textAlign: "center", marginTop: 40 }]}>Your trips will appear here.</Text>}
      renderItem={({ item }) => {
        const when = new Date(item.pickup_time ?? item.created_at);
        return (
          <Pressable onPress={() => router.push({ pathname: "/trip/[id]", params: { id: item.id } })} accessibilityRole="button"
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.bg }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={text.label}>
                {when.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, {when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                {item.status !== "completed" ? ` · ${tripHeadline(item.status, false).title}` : ""}
              </Text>
              <Text style={text.body} numberOfLines={1}>{item.dropoff_address ?? item.pickup_address}</Text>
              <Text style={text.muted} numberOfLines={1}>from {item.pickup_address}</Text>
              {item.status === "completed" && item.rating == null && <Text style={styles.rate}>Rate this trip ›</Text>}
            </View>
            <Text style={text.h2}>{item.status === "completed" ? formatMoney(item.fare_final ?? item.fare_estimate, account.currency) : ""}</Text>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: { maxWidth: 560, width: "100%", alignSelf: "center", paddingBottom: 24 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, backgroundColor: colors.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rate: { color: colors.offered, fontWeight: "600", marginTop: 2 },
});
