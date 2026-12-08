import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";

export const colors = {
  ink: "#0f172a", muted: "#64748b", line: "#e2e8f0", bg: "#f8fafc", card: "#ffffff",
  available: "#16a34a", offered: "#d97706", busy: "#2563eb", offline: "#94a3b8",
  danger: "#b91c1c", dangerBg: "#fef2f2", warnBg: "#fffbeb", warn: "#92400e",
};

type ButtonProps = {
  title: string; onPress: () => void; variant?: "primary" | "secondary" | "danger" | "success";
  disabled?: boolean; busy?: boolean; large?: boolean; style?: ViewStyle; accessibilityHint?: string;
};

export function Button({ title, onPress, variant = "primary", disabled, busy, large, style, accessibilityHint }: ButtonProps) {
  const bg = { primary: colors.ink, secondary: colors.card, danger: colors.card, success: colors.available }[variant];
  const fg = { primary: "#fff", secondary: colors.ink, danger: colors.danger, success: "#fff" }[variant];
  const border = variant === "secondary" ? colors.line : variant === "danger" ? "#fca5a5" : bg;
  return (
    <Pressable
      onPress={onPress} disabled={disabled || busy} accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} accessibilityHint={accessibilityHint}
      style={({ pressed }) => [
        styles.button, { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        large && styles.large, style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, { color: fg }, large && styles.largeText]}>{title}</Text>}
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Banner({ text, tone = "warn" }: { text: string; tone?: "warn" | "danger" }) {
  return (
    <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: tone === "warn" ? colors.warnBg : colors.dangerBg }]}>
      <Text style={{ color: tone === "warn" ? colors.warn : colors.danger }}>{text}</Text>
    </View>
  );
}

export const text = StyleSheet.create({
  h1: { fontSize: 24, fontWeight: "700", color: colors.ink },
  h2: { fontSize: 17, fontWeight: "600", color: colors.ink },
  body: { fontSize: 16, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  label: { fontSize: 12, fontWeight: "600", color: colors.muted, textTransform: "uppercase", letterSpacing: 0.5 },
});

const styles = StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 16, fontWeight: "600" },
  large: { minHeight: 64 },
  largeText: { fontSize: 20 },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: 16, borderWidth: 1, borderColor: colors.line, gap: 10 },
  banner: { padding: 12, borderRadius: 10 },
});
