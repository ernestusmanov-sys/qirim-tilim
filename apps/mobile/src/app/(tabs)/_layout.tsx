import { Redirect, Tabs } from "expo-router";
import { ColorValue, Text } from "react-native";
import { useSession } from "@/lib/session";
import { useTheme } from "@/ui/theme";

/** Четыре вкладки ученика (макеты, утверждены 2026-10-17): курс, повторение, словарь, «я». */
export default function TabsLayout() {
  const t = useTheme();
  const { status } = useSession();
  if (status === "signedOut") return <Redirect href="/login" />;
  const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ fontSize: 18, color }}>{glyph}</Text>;
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: t.primary, tabBarInactiveTintColor: t.muted,
      tabBarStyle: { backgroundColor: t.card, borderTopColor: t.border }, sceneStyle: { backgroundColor: t.bg },
    }}>
      <Tabs.Screen name="course" options={{ title: "Курс", tabBarIcon: icon("◆") }} />
      <Tabs.Screen name="review" options={{ title: "Повторить", tabBarIcon: icon("↻") }} />
      <Tabs.Screen name="dictionary" options={{ title: "Словарь", tabBarIcon: icon("Аа") }} />
      <Tabs.Screen name="me" options={{ title: "Я", tabBarIcon: icon("●") }} />
    </Tabs>
  );
}
