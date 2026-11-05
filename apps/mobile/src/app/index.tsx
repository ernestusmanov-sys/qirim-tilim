import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useData } from "@/lib/data";
import { useSession } from "@/lib/session";
import { useTheme } from "@/ui/theme";

function Spinner() {
  const t = useTheme();
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: t.bg }}><ActivityIndicator color={t.primary} /></View>;
}

function SignedIn() {
  const { state } = useData();
  if (!state) return <Spinner />;
  return <Redirect href={state.settings.onboarded ? "/course" : "/onboarding"} />;
}

/** Нет входа — экран входа; первый запуск не пройден — знакомство; иначе — курс. */
export default function Index() {
  const { status, user } = useSession();
  if (status === "loading") return <Spinner />;
  if (status === "signedOut") return <Redirect href="/login" />;
  if (user?.mustChangePassword) return <Redirect href="/password" />;
  return <SignedIn />;
}
