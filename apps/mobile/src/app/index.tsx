import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useSession } from "@/lib/session";
import { useTheme } from "@/ui/theme";

/** Вход есть — на главный экран, нет — на экран входа. */
export default function Index() {
  const { status } = useSession();
  const t = useTheme();
  if (status === "loading") {
    return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: t.bg }}><ActivityIndicator color={t.primary} /></View>;
  }
  return <Redirect href={status === "signedIn" ? "/home" : "/login"} />;
}
