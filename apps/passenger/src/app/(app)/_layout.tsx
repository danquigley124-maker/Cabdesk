import { Stack } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Banner, Button, colors, text } from "../../components/ui";
import { AccountProvider, useAccount } from "../../lib/account";
import { useSession } from "../../lib/session";

export default function AppLayout() {
  const { session } = useSession();
  if (!session) return null;
  return (
    <AccountProvider userId={session.user.id}>
      <Gate />
    </AccountProvider>
  );
}

function Gate() {
  const account = useAccount();
  if (!account.loaded) {
    return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator /></View>;
  }
  if (!account.name) return <Welcome />;
  return (
    <Stack screenOptions={{ headerTintColor: colors.ink, contentStyle: { backgroundColor: colors.bg }, headerBackTitle: "Back" }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="book" options={{ title: "Book a car" }} />
      <Stack.Screen name="trip/[id]" options={{ title: "Your trip" }} />
      <Stack.Screen name="history" options={{ title: "Your trips" }} />
      <Stack.Screen name="account" options={{ title: "Account" }} />
    </Stack>
  );
}

/** First sign-in: drivers need a name to look for. */
function Welcome() {
  const { setName } = useAccount();
  const [name, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try { await setName(name); } catch { setError("Couldn't save. Check your connection and try again."); } finally { setBusy(false); }
  };
  return (
    <SafeAreaView style={styles.wrap}>
      <Text style={text.h1}>Welcome</Text>
      <Text style={text.muted}>What name should your driver ask for?</Text>
      <TextInput style={styles.input} value={name} onChangeText={setValue} placeholder="Your name" autoComplete="name"
        textContentType="name" autoFocus accessibilityLabel="Your name" />
      <Button title="Continue" onPress={save} busy={busy} disabled={name.trim().length < 2} />
      {error && <Banner text={error} tone="danger" />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, justifyContent: "center", gap: 12, maxWidth: 480, width: "100%", alignSelf: "center" },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 14, fontSize: 17, backgroundColor: colors.card },
});
