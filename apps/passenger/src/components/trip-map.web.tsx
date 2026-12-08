import { StyleSheet, Text, View } from "react-native";
import type { TripMapProps } from "./trip-map";
import { colors } from "./ui";

/**
 * The web booking page has no native map: a simple schematic of where the car
 * is relative to the pickup and drop-off, which is what matters while waiting.
 */
export function TripMap({ pickup, dropoff, car, height = 220 }: TripMapProps) {
  const pts = [
    { key: "pickup", p: pickup, color: colors.available, label: "Pickup" },
    ...(dropoff ? [{ key: "dropoff", p: dropoff, color: colors.danger, label: "Drop-off" }] : []),
    ...(car ? [{ key: "car", p: car, color: colors.ink, label: "Your car" }] : []),
  ];
  const lats = pts.map((x) => x.p.lat), lngs = pts.map((x) => x.p.lng);
  const pad = 0.002;
  const [minLat, maxLat] = [Math.min(...lats) - pad, Math.max(...lats) + pad];
  const [minLng, maxLng] = [Math.min(...lngs) - pad, Math.max(...lngs) + pad];
  const pos = (lat: number, lng: number) => ({
    left: `${8 + ((lng - minLng) / (maxLng - minLng)) * 84}%` as const,
    top: `${8 + ((maxLat - lat) / (maxLat - minLat)) * 84}%` as const,
  });
  return (
    <View style={[styles.box, { height }]} accessibilityLabel="Where your car is">
      {pts.map(({ key, p, color, label }) => (
        <View key={key} style={[styles.pin, pos(p.lat, p.lng)]}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={styles.label} numberOfLines={1}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: "#e8eef5", overflow: "hidden" },
  pin: { position: "absolute", alignItems: "center", transform: [{ translateX: -45 }, { translateY: -7 }], width: 90 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: "#fff" },
  label: { fontSize: 11, color: colors.ink, marginTop: 2, fontWeight: "600" },
});
