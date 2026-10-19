import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { flatten, lessonStatuses, LessonStatus, nextLesson } from "@/lib/course";
import { useData } from "@/lib/data";
import { Body, Button, Card, Notice, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** Курс: A0 → A1 → разделы → темы → уроки; уроки — по порядку (решение владельца 2026-10-17). */
export default function Course() {
  const t = useTheme();
  const data = useData();
  const { snapshot, state } = data;
  const lessons = useMemo(() => (snapshot ? flatten(snapshot) : []), [snapshot]);
  const statuses = useMemo(() => lessonStatuses(lessons, state?.progress ?? new Map(), state?.settings.start_level ?? null),
    [lessons, state]);
  const next = nextLesson(lessons, statuses);

  if (!snapshot) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}
          refreshControl={<RefreshControl refreshing={data.syncing} onRefresh={data.sync} colors={[t.primary]} />}>
          <Title>Курс</Title>
          <Body muted>{data.syncing ? "Скачиваем курс…" : "Курс ещё не скачан. Для первой загрузки нужен интернет."}</Body>
          {data.syncError && <Notice kind="error">{data.syncError}</Notice>}
          <Button title="Скачать" onPress={data.sync} busy={data.syncing} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const open = (id: string) => router.push({ pathname: "/lesson/[id]", params: { id } });
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}
        refreshControl={<RefreshControl refreshing={data.syncing} onRefresh={data.sync} colors={[t.primary]} />}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <Title>{snapshot.course.title}</Title>
          {!!state?.xp.streak && <Text style={{ color: t.accent, fontWeight: "700" }}>серия {state.xp.streak}</Text>}
        </View>
        {state && <Body muted>Сегодня {state.xp.today} из {state.xp.daily_goal} XP</Body>}
        {next && <Button title={`${statuses.get(next.id) === "in_progress" ? "Продолжить" : "Дальше"}: ${next.title}`} onPress={() => open(next.id)} />}
        {snapshot.levels.map((lv) => (
          <View key={lv.code} style={{ gap: 12 }}>
            <Text style={{ fontSize: 13, letterSpacing: 1, color: t.accent, fontWeight: "700" }}>{lv.code}{lv.title && lv.title !== lv.code ? ` · ${lv.title}` : ""}</Text>
            {lv.sections.map((sc) => (
              <View key={sc.title} style={{ gap: 12 }}>
                {/* Раздел («Первые слова», «Ступень 1», «Темы») — заголовком, чтобы список курса читался по частям. */}
                <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: "700", color: t.text, marginTop: 4 }}>{sc.title}</Text>
                {sc.topics.map((tp) => {
                  const done = tp.lessons.filter((l) => statuses.get(l.id) === "completed").length;
                  return (
                    <Card key={`${sc.title}/${tp.title}`}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                        <Text style={{ fontSize: 17, fontWeight: "700", color: t.text, flex: 1 }}>{tp.title}</Text>
                        <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }}>{done} из {tp.lessons.length}</Text>
                      </View>
                      {!!tp.goal && <Body muted>{tp.goal}</Body>}
                      {tp.lessons.map((l, i) => <LessonRow key={l.id} n={i + 1} title={l.title} status={statuses.get(l.id) ?? "locked"} onPress={() => open(l.id)} />)}
                    </Card>
                  );
                })}
              </View>
            ))}
          </View>
        ))}
        {data.syncError && <Notice>{data.syncError}</Notice>}
      </ScrollView>
    </SafeAreaView>
  );
}

function LessonRow({ n, title, status, onPress }: { n: number; title: string; status: LessonStatus; onPress(): void }) {
  const t = useTheme();
  const locked = status === "locked";
  const mark = status === "completed" ? "✓" : locked ? "·" : String(n);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, opacity: locked ? 0.45 : 1 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center",
        backgroundColor: status === "completed" ? t.ok : t.border }}>
        <Text style={{ fontSize: 12, fontWeight: "700", color: status === "completed" ? t.card : t.text }}>{mark}</Text>
      </View>
      <Text style={{ flex: 1, fontSize: 16, color: t.text, fontWeight: status === "in_progress" || status === "open" ? "600" : "400" }}>{title}</Text>
      {status === "in_progress" && <Text style={{ fontSize: 12, color: t.accent }}>начат</Text>}
      {locked && <Text style={{ fontSize: 12, color: t.muted }}>после предыдущего</Text>}
    </Pressable>
  );
}
