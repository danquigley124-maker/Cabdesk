import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { toE164 } from "@cabdesk/shared";
import { Banner, Button, colors, text } from "../components/ui";
import { supabase } from "../lib/supabase";

// Country for numbers typed without one (07700... -> +447700...).
const COUNTRY_CODE = process.env.EXPO_PUBLIC_DEFAULT_COUNTRY_CODE || "44";

type Mode = "email" | "phone";

export default function Login() {
  const [mode, setMode] = useState<Mode>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<{ error: { message: string } | null }>) {
    setBusy(true); setError(null);
    try {
      const { error } = await fn();
      if (error) setError(error.message);
      return !error;
    } catch {
      setError("No connection. Check your signal and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  // After sign-in the root layout's guard swaps this screen for the app.
  const signInEmail = () => run(() => supabase.auth.signInWithPassword({ email: email.trim(), password }));
  const sendCode = async () => {
    const p = toE164(phone, COUNTRY_CODE);
    if (!p) { setError("Enter your phone number with the country code, e.g. +44 7700 900123."); return; }
    // Drivers are set up by the office, so never create an account here.
    if (await run(() => supabase.auth.signInWithOtp({ phone: p, options: { shouldCreateUser: false } }))) setCodeSent(true);
  };
  const verify = () => run(() => supabase.auth.verifyOtp({ phone: toE164(phone, COUNTRY_CODE)!, token: code.trim(), type: "sms" }));

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.wrap}>
        <Text style={text.h1}>CabDesk Driver</Text>
        <Text style={[text.muted, { marginBottom: 12 }]}>Sign in to start your shift</Text>

        <View style={styles.tabs} accessibilityRole="tablist">
          {(["email", "phone"] as const).map((m) => (
            <Pressable key={m} onPress={() => { setMode(m); setError(null); }} accessibilityRole="tab"
              accessibilityState={{ selected: mode === m }} style={[styles.tab, mode === m && styles.tabOn]}>
              <Text style={[styles.tabText, mode === m && { color: "#fff" }]}>{m === "email" ? "Email" : "Phone"}</Text>
            </Pressable>
          ))}
        </View>

        {mode === "email" ? (
          <>
            <TextInput style={styles.input} placeholder="Email" autoCapitalize="none" autoComplete="email"
              keyboardType="email-address" textContentType="username" value={email} onChangeText={setEmail}
              accessibilityLabel="Email" />
            <TextInput style={styles.input} placeholder="Password" secureTextEntry autoComplete="password"
              textContentType="password" value={password} onChangeText={setPassword} accessibilityLabel="Password"
              onSubmitEditing={signInEmail} />
            <Button title="Sign in" onPress={signInEmail} busy={busy} disabled={!email || !password} />
          </>
        ) : !codeSent ? (
          <>
            <TextInput style={styles.input} placeholder="+44 7700 900123" keyboardType="phone-pad" autoComplete="tel"
              textContentType="telephoneNumber" value={phone} onChangeText={setPhone} accessibilityLabel="Phone number" />
            <Button title="Text me a code" onPress={sendCode} busy={busy} disabled={!phone} />
          </>
        ) : (
          <>
            <Text style={text.muted}>Enter the 6-digit code sent to {phone}.</Text>
            <TextInput style={styles.input} placeholder="123456" keyboardType="number-pad" autoComplete="sms-otp"
              textContentType="oneTimeCode" maxLength={6} value={code} onChangeText={setCode} accessibilityLabel="Code" />
            <Button title="Sign in" onPress={verify} busy={busy} disabled={code.trim().length < 6} />
            <Button title="Use a different number" variant="secondary" onPress={() => { setCodeSent(false); setCode(""); }} />
          </>
        )}
        {error && <Banner tone="danger" text={error} />}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, justifyContent: "center", gap: 12 },
  tabs: { flexDirection: "row", borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 3 },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: "center" },
  tabOn: { backgroundColor: colors.ink },
  tabText: { fontWeight: "600", color: colors.ink },
  input: { borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, padding: 14, fontSize: 17, backgroundColor: "#fff" },
});
