import { useColorScheme } from "react-native";

/**
 * Цвета приложения. Свой вид, не копия чужих приложений (раздел 36 ТЗ): спокойный бирюзовый
 * (крымское море) и тёплый золотой (тамга, вышивка) на светлом и тёмном фоне.
 */
const light = {
  bg: "#F7F5F0", card: "#FFFFFF", text: "#1D2428", muted: "#5C6970", border: "#DCD8CE",
  primary: "#0F6E78", onPrimary: "#FFFFFF", accent: "#C8912E", danger: "#B3261E", ok: "#2E7D4F",
};
const dark: typeof light = {
  bg: "#111618", card: "#1B2225", text: "#ECEFEF", muted: "#9AA7AD", border: "#2D383C",
  primary: "#4FB3BD", onPrimary: "#0B1416", accent: "#E0B062", danger: "#F2B8B5", ok: "#7DCB9B",
};
export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}
