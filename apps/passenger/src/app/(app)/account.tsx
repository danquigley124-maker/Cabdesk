import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { PlaceSearch } from "../../components/place-search";
import { Banner, Button, Card, colors, text } from "../../components/ui";
import { useAccount } from "../../lib/account";
import { supabase } from "../../lib/supabase";

const LABELS = ["Home", "Work"];

export default function Account() {
  const account = useAccount();
  const [name, setName] = useState(account.name ?? "");
  const [editing, setEditing] = useState<string | null>(null);   // which saved place is being set
  const [message, setMessage] = useState<{ text: string; tone: "warn" | "danger" } | null>(null);

  const run = async (fn: () => Promise<void>, ok: string) => {
    try { await fn(); setMessage({ text: ok, tone: "warn" }); } catch { setMessage({ text: "Couldn't save. Check your connection.", tone: "danger" }); }
  };
  const labels = [...new Set([...LABELS, ...account.savedPlaces.map((p) => p.label)])];

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Card>
        <Text style={text.label}>Name</Text>
        <TextInput value={name} onChangeText={setName} style={styles.input} autoComplete="name" accessibilityLabel="Name" />
        <Button title="Save name" variant="secondary" disabled={name.trim().length < 2 || name.trim() === account.name}
          onPress={() => void run(() => account.setName(name), "Name saved.")} />
        {account.phone && <Text style={text.muted}>Signed in as {account.phone}</Text>}
      </Card>

      <Card>
        <Text style={text.label}>Saved places</Text>
        {labels.map((label) => {
          const p = account.savedPlaces.find((x) => x.label === label);
          return (
            <View key={label} style={styles.placeRow}>
              <Pressable onPress={() => setEditing(label)} accessibilityRole="button" style={{ flex: 1 }}
                accessibilityLabel={p ? `${label}: ${p.address}. Change` : `Set ${label}`}>
                <Text style={text.h2}>{label}</Text>
                <Text style={text.muted} numberOfLines={1}>{p?.address ?? "Not set"}</Text>
              </Pressable>
              {p && (
                <Pressable onPress={() => void run(() => account.removePlace(label), `${label} removed.`)} accessibilityRole="button"
                  accessibilityLabel={`Remove ${label}`} hitSlop={10}>
                  <Text style={styles.remove}>Remove</Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </Card>

      {message && <Banner text={message.text} tone={message.tone} />}
      <Button title="Sign out" variant="danger" onPress={() => void supabase.auth.signOut()} />

      <Modal visible={!!editing} animationType="slide" onRequestClose={() => setEditing(null)}>
        {editing && (
          <PlaceSearch title={`Set ${editing}`} saved={[]} currentLocation onClose={() => setEditing(null)}
            onPick={(place) => { const label = editing; setEditing(null); void run(() => account.savePlace({ ...place, label }), `${label} saved.`); }} />
        )}
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, fontSize: 16 },
  placeRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 },
  remove: { color: colors.danger, fontWeight: "600" },
});
