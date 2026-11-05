import { Stack } from "expo-router";
import { SQLiteProvider } from "expo-sqlite";
import { StatusBar } from "expo-status-bar";
import { ReactNode } from "react";
import { DataProvider } from "@/lib/data";
import { DB_NAME, migrate } from "@/lib/db";
import { SessionProvider, useSession } from "@/lib/session";
import { useTheme } from "@/ui/theme";

/** Данные ученика — только при входе; другой ученик — новый провайдер (key), без чужого состояния. */
function LearnerData({ children }: { children: ReactNode }) {
  const { status, user } = useSession();
  // С временным паролем сервер не пускает к данным — синхронизацию не начинаем до смены пароля.
  if (status !== "signedIn" || !user || user.mustChangePassword) return <>{children}</>;
  return <DataProvider key={user.id}>{children}</DataProvider>;
}

export default function RootLayout() {
  const t = useTheme();
  return (
    <SQLiteProvider databaseName={DB_NAME} onInit={migrate}>
      <SessionProvider>
        <LearnerData>
          <StatusBar style="auto" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }} />
        </LearnerData>
      </SessionProvider>
    </SQLiteProvider>
  );
}
