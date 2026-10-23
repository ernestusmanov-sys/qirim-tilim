import { Redirect, Tabs } from "expo-router";
import { ColorValue } from "react-native";
import { Text } from "@/ui/text";
import { useSession } from "@/lib/session";
import { useTheme } from "@/ui/theme";

/** Четыре вкладки ученика: учёба (путь), «Мои слова» с тренажёрами, словарь, «я» (решения владельца 2026-10-17 и 2026-10-23). */
export default function TabsLayout() {
  const t = useTheme();
  const { status } = useSession();
  if (status === "signedOut") return <Redirect href="/login" />;
  const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ fontSize: 18, color }}>{glyph}</Text>;
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: t.primary, tabBarInactiveTintColor: t.muted,
      tabBarStyle: { backgroundColor: t.card, borderTopColor: t.border }, tabBarLabelStyle: { fontFamily: "GolosText_500Medium" }, sceneStyle: { backgroundColor: t.bg },
    }}>
      <Tabs.Screen name="course" options={{ title: "Учёба", tabBarIcon: icon("◆") }} />
      <Tabs.Screen name="words" options={{ title: "Мои слова", tabBarIcon: icon("★") }} />
      <Tabs.Screen name="dictionary" options={{ title: "Словарь", tabBarIcon: icon("Аа") }} />
      <Tabs.Screen name="me" options={{ title: "Я", tabBarIcon: icon("●") }} />
    </Tabs>
  );
}
