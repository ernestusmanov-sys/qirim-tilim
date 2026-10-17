import NetInfo from "@react-native-community/netinfo";
import { levelForXp } from "@qirim/srs";
import { Redirect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, isTrustedUpdateUrl, OfflineError } from "@/lib/api";
import { kvGet } from "@/lib/db";
import { useSession } from "@/lib/session";
import { pendingCount, syncAll, SyncReport } from "@/lib/sync";
import { APP_VERSION, checkUpdate, UpdateInfo } from "@/lib/version";
import { Body, Button, Card, Notice, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

interface PulledXp { total: number; today: number; daily_goal: number; streak: number }
interface Local { release: number | null; words: number; pending: number; last: SyncReport | null; xp: PulledXp | null }

/**
 * Главный экран — пока каркас (шаг 3): синхронизация, что скачано на устройство, обновление APK.
 * Курс, уроки, словарь и повторение появятся на шагах 4–6.
 */
export default function Home() {
  const t = useTheme();
  const db = useSQLiteContext();
  const session = useSession();
  const [local, setLocal] = useState<Local>({ release: null, words: 0, pending: 0, last: null, xp: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const syncing = useRef(false);

  const refreshLocal = useCallback(async () => {
    const r = await db.getFirstAsync<{ v: number | null }>("SELECT max(version) AS v FROM releases");
    const w = await db.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM dictionary");
    const state = await kvGet<{ xp: PulledXp }>(db, "pull_state");
    setLocal({ release: r?.v ?? null, words: w?.n ?? 0, pending: await pendingCount(db), last: await kvGet<SyncReport>(db, "last_sync"),
      xp: state?.xp ?? null });
  }, [db]);

  const sync = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    setBusy(true);
    setError(null);
    try {
      const u = await checkUpdate().catch(() => null);
      setUpdate(u);
      if (u?.required) {
        setError("Эта версия приложения устарела — обновите его, чтобы синхронизировать занятия. Без обновления занятия сохраняются на телефоне.");
        return;
      }
      await syncAll(db, APP_VERSION);
    } catch (e) {
      setError(e instanceof OfflineError ? "Нет сети — занятия сохраняются на телефоне и уйдут при подключении."
        : e instanceof ApiError ? e.message : "Не удалось синхронизировать");
    } finally {
      await refreshLocal();
      setBusy(false);
      syncing.current = false;
    }
  }, [db, refreshLocal]);

  useEffect(() => {
    void refreshLocal();
    void sync();
    // Сеть вернулась — отправить накопленное (раздел 37 ТЗ: «после подключения — синхронизация»).
    let was = true;
    return NetInfo.addEventListener((s) => {
      const online = !!s.isConnected && s.isInternetReachable !== false;
      if (online && !was) void sync();
      was = online;
    });
  }, [refreshLocal, sync]);

  if (session.status === "signedOut") return <Redirect href="/login" />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}
        refreshControl={<RefreshControl refreshing={busy} onRefresh={sync} colors={[t.primary]} />}>
        <View style={{ gap: 4, marginTop: 12 }}>
          {/* Интерфейс — по-русски: крымскотатарский текст в приложении проходит проверку, как в уроках (раздел 42). */}
          <Title>Здравствуйте{session.user?.name ? `, ${session.user.name}` : ""}!</Title>
          <Body muted>Курс и уроки появятся здесь в следующих версиях приложения.</Body>
        </View>

        {update?.available && (
          <Card>
            <Body>Вышла новая версия {update.latest}.</Body>
            <Button title="Скачать обновление" onPress={() => isTrustedUpdateUrl(update.url) && Linking.openURL(update.url)} />
          </Card>
        )}

        {local.xp && (
          <Card>
            <Body>Уровень {levelForXp(local.xp.total).level} · {local.xp.total} XP · серия {local.xp.streak}</Body>
            <Body muted>Сегодня {local.xp.today} из {local.xp.daily_goal} XP</Body>
          </Card>
        )}

        <Card>
          <Body>На телефоне: {local.release ? `курс, версия ${local.release}` : "курс ещё не скачан"}; слов в словаре — {local.words}.</Body>
          <Body muted>Не отправлено на сервер: {local.pending}.</Body>
          <Body muted>Синхронизация: {local.last ? new Date(local.last.at).toLocaleString("ru-RU") : "ещё не было"}.</Body>
          {error && <Notice kind="error">{error}</Notice>}
          <Button title="Синхронизировать" onPress={sync} busy={busy} />
        </Card>

        {local.pending > 0 && <Notice kind="error">Перед выходом приложение попробует отправить {local.pending} неотправленных записей. Без сети они пропадут.</Notice>}
        <Button kind="danger" title="Выйти" onPress={() => void session.signOut()} />
        <Notice>Версия приложения {APP_VERSION}</Notice>
      </ScrollView>
    </SafeAreaView>
  );
}
