import { levelForXp } from "@qirim/srs";
import { Linking, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { isTrustedUpdateUrl } from "@/lib/api";
import { useData } from "@/lib/data";
import { useSession } from "@/lib/session";
import { APP_VERSION } from "@/lib/version";
import { Body, Button, Card, Notice, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** «Я»: уровень, XP, серия, достижения; синхронизация и обновление приложения; выход. */
export default function Me() {
  const t = useTheme();
  const session = useSession();
  const data = useData();
  const xp = data.state?.xp;
  const lvl = levelForXp(xp?.total ?? 0);
  const studying = data.state?.items.filter((i) => i.studying).length ?? 0;
  const completed = data.state ? [...data.state.progress.values()].filter((s) => s === "completed").length : 0;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}
        refreshControl={<RefreshControl refreshing={data.syncing} onRefresh={data.sync} colors={[t.primary]} />}>
        <Title>{session.user?.name ?? "Профиль"}</Title>

        {data.update?.available && (
          <Card>
            <Body>Вышла новая версия {data.update.latest}.</Body>
            <Button title="Скачать обновление" onPress={() => isTrustedUpdateUrl(data.update!.url) && Linking.openURL(data.update!.url)} />
          </Card>
        )}

        <Card>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 18, fontWeight: "700", color: t.text }}>Уровень {lvl.level}</Text>
            <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }}>{xp?.total ?? 0} / {lvl.to} XP</Text>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: t.border, overflow: "hidden" }}>
            <View style={{ width: `${(((xp?.total ?? 0) - lvl.from) / (lvl.to - lvl.from)) * 100}%`, height: "100%", backgroundColor: t.primary }} />
          </View>
          <Body muted>Серия: {xp?.streak ?? 0} · сегодня {xp?.today ?? 0} из {xp?.daily_goal ?? 20} XP</Body>
        </Card>

        <Card>
          <Row label="Слов в изучении" value={String(studying)} />
          <Row label="Уроков пройдено" value={String(completed)} />
          <Row label="Достижения" value={data.state?.achievements.map((a) => a.title).join(", ") || "пока нет"} />
        </Card>

        <Card>
          <Body muted>На телефоне: {data.snapshot ? `курс, версия ${data.snapshot.version}` : "курс не скачан"}; слов в словаре — {data.dictionaryWords}.</Body>
          <Body muted>Не отправлено: {data.pending}. Синхронизация: {data.lastSync ? new Date(data.lastSync).toLocaleString("ru-RU") : "ещё не было"}.</Body>
          {data.syncError && <Notice kind="error">{data.syncError}</Notice>}
          <Button kind="plain" title="Синхронизировать" onPress={data.sync} busy={data.syncing} />
        </Card>

        {data.pending > 0 && <Notice kind="error">Перед выходом приложение попробует отправить {data.pending} неотправленных записей. Без сети они пропадут.</Notice>}
        <Button kind="danger" title="Выйти" onPress={() => void session.signOut()} />
        <Notice>Версия приложения {APP_VERSION}</Notice>
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
      <Text style={{ color: t.muted, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: "600", flexShrink: 1, textAlign: "right" }}>{value}</Text>
    </View>
  );
}
