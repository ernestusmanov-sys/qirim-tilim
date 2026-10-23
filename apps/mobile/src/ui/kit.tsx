import { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInputProps, View, ViewStyle } from "react-native";
import { Text, TextInput } from "./text";
import { useTheme } from "./theme";

/** Небольшой набор элементов интерфейса — одинаковый вид на всех экранах. */

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[s.card, { backgroundColor: t.card, borderColor: t.border }, style]}>{children}</View>;
}

export function Title({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={[s.title, { color: t.text }]}>{children}</Text>;
}

export function Body({ children, muted }: { children: ReactNode; muted?: boolean }) {
  const t = useTheme();
  return <Text style={[s.body, { color: muted ? t.muted : t.text }]}>{children}</Text>;
}

/** Ширина колонки на планшете: макеты — телефонные, на широком экране содержимое не растягивается. */
export const COLUMN = 560;
export const column = { width: "100%", maxWidth: COLUMN, alignSelf: "center" } as const;

export function Button({ title, onPress, busy, kind = "primary", disabled, color }: {
  title: string; onPress: () => void; busy?: boolean; kind?: "primary" | "plain" | "danger"; disabled?: boolean;
  /** Цвет заливки вместо основного — зелёная «Дальше» после верного ответа, красная после ошибки. */
  color?: string;
}) {
  const t = useTheme();
  const bg = kind === "primary" ? color ?? t.primary : "transparent";
  const fg = kind === "primary" ? (color ? t.card : t.onPrimary) : kind === "danger" ? t.danger : t.primary;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={busy || disabled}
      style={({ pressed }) => [s.button, { backgroundColor: bg, opacity: pressed || disabled ? 0.6 : 1,
        borderColor: kind === "primary" ? bg : t.border }]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.buttonText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const t = useTheme();
  const { label, style, ...rest } = props;
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.label, { color: t.muted }]}>{label}</Text>
      <TextInput placeholderTextColor={t.muted} {...rest}
        style={[s.input, { color: t.text, borderColor: t.border, backgroundColor: t.card }, style]} />
    </View>
  );
}

export function Notice({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "error" }) {
  const t = useTheme();
  return <Text style={[s.body, { color: kind === "error" ? t.danger : t.muted }]}>{children}</Text>;
}

const s = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 16, gap: 10 },
  title: { fontSize: 24, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 22 },
  label: { fontSize: 13 },
  button: { minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
});
