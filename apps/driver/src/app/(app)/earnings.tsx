import { useEffect, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { formatMoney } from "@cabdesk/shared";
import { Banner, Card, colors, text } from "../../components/ui";
import { useDriverContext } from "../../lib/driver-context";
import { earningsSummary, type CompletedTrip } from "../../lib/policy";
import { supabase } from "../../lib/supabase";

type Trip = CompletedTrip & { id: string; number: number; pickup_address: string; dropoff_address: string | null; payment_method: string };

export default function Earnings() {
  const { userId } = useDriverContext();
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchTrips = async () => {
    const since = new Date(); since.setDate(since.getDate() - 8);
    const { data, error } = await supabase.from("bookings")
      .select("id, number, pickup_address, dropoff_address, payment_method, fare_final, fare_estimate, updated_at")
      .eq("driver_id", userId).eq("status", "completed").gte("updated_at", since.toISOString())
      .order("updated_at", { ascending: false });
    if (error) { setError(error.message); return; }
    setError(null);
    setTrips((data ?? []) as Trip[]);
  };
  const pullToRefresh = async () => {
    setRefreshing(true);
    await fetchTrips();
    setRefreshing(false);
  };
  // fetchTrips() only sets state after its await resolves.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { void fetchTrips(); }, [userId]);

  const sum = trips ? earningsSummary(trips, new Date()) : null;
  return (
    <FlatList
      data={trips ?? []}
      keyExtractor={(t) => t.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />}
      contentContainerStyle={styles.page}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          {error && <Banner tone="danger" text={error} />}
          <View style={styles.tiles}>
            <Card style={styles.tile}><Text style={text.label}>Today</Text>
              <Text style={styles.amount}>{formatMoney(sum?.today.total ?? 0)}</Text>
              <Text style={text.muted}>{sum?.today.trips ?? 0} trips</Text></Card>
            <Card style={styles.tile}><Text style={text.label}>This week</Text>
              <Text style={styles.amount}>{formatMoney(sum?.week.total ?? 0)}</Text>
              <Text style={text.muted}>{sum?.week.trips ?? 0} trips</Text></Card>
          </View>
          <Text style={text.label}>Recent trips</Text>
        </View>
      }
      ListEmptyComponent={trips ? <Text style={text.muted}>No completed trips in the last week.</Text> : undefined}
      renderItem={({ item }) => (
        <View style={styles.trip}>
          <View style={{ flex: 1 }}>
            <Text style={text.body} numberOfLines={1}>#{item.number} {item.pickup_address}</Text>
            <Text style={text.muted} numberOfLines={1}>
              {new Date(item.updated_at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} · {item.payment_method}
            </Text>
          </View>
          <Text style={styles.fare}>{formatMoney(item.fare_final ?? item.fare_estimate)}</Text>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  tiles: { flexDirection: "row", gap: 12 },
  tile: { flex: 1 },
  amount: { fontSize: 26, fontWeight: "800", color: colors.ink },
  trip: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  fare: { fontSize: 16, fontWeight: "700", color: colors.ink },
});
