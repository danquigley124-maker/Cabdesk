import * as Location from "expo-location";
import { useRef, useState } from "react";
import { ActivityIndicator, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { PlaceSuggestion } from "@cabdesk/shared";
import { newSearchSession, resolvePlace, searchPlaces } from "../lib/places";
import type { Place, SavedPlace } from "../lib/trip";
import { Banner, colors, text } from "./ui";

type Props = {
  title: string;
  saved: SavedPlace[];
  currentLocation?: boolean;
  onPick(place: Place): void;
  onClose(): void;
};

/** Full-screen address picker: current location, saved places, then search results. */
export function PlaceSearch({ title, saved, currentLocation, onPick, onClose }: Props) {
  const [session] = useState(newSearchSession);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ q: string; list: PlaceSuggestion[] }>({ q: "", list: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const onChange = (value: string) => {
    setQ(value);
    clearTimeout(timer.current);
    if (value.trim().length < 3) return;
    timer.current = setTimeout(async () => {
      try {
        const list = await searchPlaces(value, session);
        setResults({ q: value, list });
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      }
    }, 300);
  };

  const choose = async (s: PlaceSuggestion) => {
    setBusy(true);
    try {
      const place = await resolvePlace(s.id, session);
      if (place) onPick({ ...place, address: place.address || [s.primary, s.secondary].filter(Boolean).join(", ") });
      else setError("Couldn't find that address. Try another.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const here = async () => {
    setBusy(true); setError(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) { setError("Allow location access, or search for your address."); return; }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const { latitude: lat, longitude: lng } = pos.coords;
      let address = "Current location";
      if (Platform.OS !== "web") {
        const [a] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng }).catch(() => []);
        const line = a && [[a.streetNumber, a.street].filter(Boolean).join(" "), a.city, a.postalCode].filter(Boolean).join(", ");
        if (line) address = line;
      }
      onPick({ address, lat, lng });
    } catch {
      setError("Couldn't get your location. Search for your address instead.");
    } finally {
      setBusy(false);
    }
  };

  const showResults = q.trim().length >= 3 && results.q === q;
  return (
    <SafeAreaView style={styles.wrap}>
      <View style={styles.head}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12}>
          <Text style={styles.back}>‹</Text>
        </Pressable>
        <Text style={text.h2}>{title}</Text>
      </View>
      <TextInput autoFocus value={q} onChangeText={onChange} placeholder="Search for an address or place"
        style={styles.input} autoCorrect={false} accessibilityLabel={title} returnKeyType="search" />
      {error && <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}><Banner text={error} tone="danger" /></View>}
      {busy && <ActivityIndicator style={{ margin: 12 }} />}
      <FlatList
        keyboardShouldPersistTaps="handled"
        data={showResults ? results.list : []}
        keyExtractor={(s) => s.id}
        ListHeaderComponent={showResults ? undefined : (
          <View>
            {currentLocation && <Row primary="Use my current location" secondary="" icon="◎" onPress={here} />}
            {saved.map((p) => <Row key={p.label} primary={p.label} secondary={p.address} icon="★" onPress={() => onPick(p)} />)}
          </View>
        )}
        ListEmptyComponent={showResults ? <Text style={[text.muted, { padding: 16 }]}>No matches. Try a postcode or street name.</Text> : undefined}
        renderItem={({ item }) => <Row primary={item.primary} secondary={item.secondary} icon="⌖" onPress={() => void choose(item)} />}
      />
    </SafeAreaView>
  );
}

function Row({ primary, secondary, icon, onPress }: { primary: string; secondary: string; icon: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.bg }]}>
      <Text style={styles.icon}>{icon}</Text>
      <View style={{ flex: 1 }}>
        <Text style={text.body} numberOfLines={1}>{primary}</Text>
        {!!secondary && <Text style={text.muted} numberOfLines={1}>{secondary}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.card },
  head: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  back: { fontSize: 32, lineHeight: 32, color: colors.ink },
  input: { marginHorizontal: 16, marginBottom: 8, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 14, fontSize: 16, backgroundColor: colors.bg },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  icon: { width: 20, textAlign: "center", color: colors.muted, fontSize: 16 },
});
