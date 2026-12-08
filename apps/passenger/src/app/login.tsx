import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { toE164 } from "@cabdesk/shared";
import { Banner, Button, colors, text } from "../components/ui";
import { supabase } from "../lib/supabase";

// Country for numbers typed without one (07700... -> +447700...).
const COUNTRY_CODE = process.env.EXPO_PUBLIC_DEFAULT_COUNTRY_CODE || "44";

/** Sign up and sign in are the same: a code by SMS. Email + password is kept for test accounts. */
export default function Login() {
  const [mode, setMode] = useState<"phone" | "email">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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

  const sendCode = async () => {
    const p = toE164(phone, COUNTRY_CODE);
    if (!p) { setError("Enter your mobile number, e.g. 07700 900123 or +44 7700 900123."); return; }
    if (await run(() => supabase.auth.signInWithOtp({ phone: p }))) setCodeSent(true);
  };
  // After sign-in the root layout's guard swaps this screen for the app.
  const verify = () => run(() => supabase.auth.verifyOtp({ phone: toE164(phone, COUNTRY_CODE)!, token: code.trim(), type: "sms" }));
  const signInEmail = () => run(() => supabase.auth.signInWithPassword({ email: email.trim(), password }));

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.wrap}>
        <Text style={styles.brand}>CabDesk</Text>
        <Text style={[text.muted, { marginBottom: 16 }]}>Book a taxi in a few taps</Text>

        {mode === "phone" ? (
          !codeSent ? (
            <>
              <Text style={text.label}>Mobile number</Text>
              <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholder="07700 900123"
                keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" accessibilityLabel="Mobile number" />
              <Button title="Send me a code" onPress={sendCode} busy={busy} disabled={!phone.trim()} />
              <Text style={text.muted}>New here? The same code creates your account.</Text>
            </>
          ) : (
            <>
              <Text style={text.body}>Enter the 6-digit code we sent to {toE164(phone, COUNTRY_CODE)}.</Text>
              <TextInput style={styles.input} value={code} onChangeText={setCode} placeholder="123456" keyboardType="number-pad"
                autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} accessibilityLabel="Code" />
              <Button title="Continue" onPress={verify} busy={busy} disabled={code.trim().length < 6} />
              <Pressable onPress={() => { setCodeSent(false); setCode(""); }} accessibilityRole="button">
                <Text style={styles.link}>Use a different number</Text>
              </Pressable>
            </>
          )
        ) : (
          <>
            <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email" autoCapitalize="none"
              keyboardType="email-address" autoComplete="email" accessibilityLabel="Email" />
            <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry
              autoComplete="password" accessibilityLabel="Password" />
            <Button title="Sign in" onPress={signInEmail} busy={busy} disabled={!email.trim() || !password} />
          </>
        )}
        {error && <Banner text={error} tone="danger" />}
        <Pressable onPress={() => { setMode(mode === "phone" ? "email" : "phone"); setError(null); }} accessibilityRole="button">
          <Text style={[styles.link, { marginTop: 24 }]}>{mode === "phone" ? "Sign in with email instead" : "Sign in with your phone instead"}</Text>
        </Pressable>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, justifyContent: "center", gap: 12, maxWidth: 480, width: "100%", alignSelf: "center" },
  brand: { fontSize: 34, fontWeight: "800", color: colors.ink },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 14, fontSize: 17, backgroundColor: colors.card },
  link: { color: colors.ink, textDecorationLine: "underline", textAlign: "center", fontSize: 15 },
});
