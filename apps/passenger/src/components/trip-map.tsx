import { useEffect, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import MapView, { Marker, type LatLng as MapLatLng } from "react-native-maps";
import type { LatLng } from "@cabdesk/shared";
import type { CarPosition } from "../lib/use-trip";
import { colors } from "./ui";

export type TripMapProps = { pickup: LatLng; dropoff: LatLng | null; car: CarPosition | null; height?: number };

const toMap = (p: LatLng): MapLatLng => ({ latitude: p.lat, longitude: p.lng });

/** Pickup, drop-off and the live car. Apple Maps on iOS, Google Maps on Android. */
export function TripMap({ pickup, dropoff, car, height = 260 }: TripMapProps) {
  const map = useRef<MapView>(null);
  const points = [pickup, ...(car ? [car] : dropoff ? [dropoff] : [])];
  const key = points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join("|");

  // Keep everything in view as the car moves (re-fit only when it has moved a bit).
  useEffect(() => {
    map.current?.fitToCoordinates(points.map(toMap), {
      edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <MapView ref={map} style={{ height }} initialRegion={{ ...toMap(pickup), latitudeDelta: 0.03, longitudeDelta: 0.03 }}
      showsUserLocation={false} toolbarEnabled={false} accessibilityLabel="Map of your trip">
      <Marker coordinate={toMap(pickup)} title="Pickup" pinColor="green" />
      {dropoff && <Marker coordinate={toMap(dropoff)} title="Drop-off" />}
      {car && (
        <Marker coordinate={toMap(car)} title="Your car" anchor={{ x: 0.5, y: 0.5 }} flat
          rotation={car.heading ?? 0}>
          <View style={styles.car}><Text style={styles.carText}>▲</Text></View>
        </Marker>
      )}
    </MapView>
  );
}

const styles = StyleSheet.create({
  car: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.ink, borderWidth: 3, borderColor: "#fff", alignItems: "center", justifyContent: "center" },
  carText: { color: "#fff", fontSize: 11 },
});
