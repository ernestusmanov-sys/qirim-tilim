import { ComponentProps } from "react";
import { StyleSheet, Text as RNText, TextInput as RNTextInput, TextStyle } from "react-native";

/**
 * Шрифты макета (`21-learning-redesign.md`, макет «Учёба в Qırım Tilim»): текст — Golos Text, крупные заголовки —
 * Unbounded (`DISPLAY`). Файлы встроены в APK (assets/fonts, плагин expo-font): на Android у каждого начертания
 * своё имя, поэтому начертание выбирается по fontWeight, а сам fontWeight сбрасывается — иначе система
 * дорисует жирность поверх жирного файла.
 */
export const DISPLAY = "Unbounded_700Bold";
const GOLOS: Record<string, string> = {
  "100": "GolosText_400Regular", "200": "GolosText_400Regular", "300": "GolosText_400Regular", "400": "GolosText_400Regular",
  normal: "GolosText_400Regular", "500": "GolosText_500Medium", "600": "GolosText_600SemiBold",
  "700": "GolosText_700Bold", bold: "GolosText_700Bold", "800": "GolosText_700Bold", "900": "GolosText_700Bold",
};

function font(style: ComponentProps<typeof RNText>["style"]): TextStyle {
  const s = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  if (s.fontFamily) return {};
  return { fontFamily: GOLOS[String(s.fontWeight ?? "400")] ?? GOLOS["400"], fontWeight: "normal" };
}

// React 19: ref — обычное свойство, проходит вместе с остальными.
export function Text(props: ComponentProps<typeof RNText>) {
  return <RNText {...props} style={[props.style, font(props.style)]} />;
}

export function TextInput(props: ComponentProps<typeof RNTextInput>) {
  return <RNTextInput {...props} style={[props.style, font(props.style)]} />;
}
