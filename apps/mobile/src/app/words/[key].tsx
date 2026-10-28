import { router, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { ScrollView, View } from "react-native";
import { Text } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { lessonWords, taughtPhrases } from "@/lib/engine";
import { findTopic } from "@/lib/path";
import { Body, Card, column, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** «Слова темы» — бывшая таблица из начала урока; открывается по желанию (решение владельца 2026-10-23). */
export default function TopicWords() {
  const t = useTheme();
  const { key } = useLocalSearchParams<{ key: string }>();
  const snap = useData().snapshot;
  const found = useMemo(() => (snap ? findTopic(snap, key) : null), [snap, key]);
  const lessons = found?.topic.lessons ?? [];
  const words = useMemo(() => lessons.flatMap(lessonWords).filter((w, i, a) => a.findIndex((x) => x.lexeme_id === w.lexeme_id) === i), [lessons]);
  const phrases = useMemo(() => (snap ? lessons.flatMap((l) => taughtPhrases(snap, l)) : []), [snap, lessons]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={[{ padding: 20, gap: 14 }, column]}>
        <Text accessibilityRole="button" onPress={() => router.back()} style={{ color: t.primary, fontSize: 16 }}>← Назад</Text>
        {found && <Text style={{ color: t.muted }}>{found.level} · {found.section}</Text>}
        <Title>{found?.topic.title ?? "Тема"} · слова темы</Title>
        {words.length ? (
          <Card style={{ gap: 0, paddingVertical: 6 }}>
            {words.map((w, i) => (
              <View key={w.lexeme_id} style={{ flexDirection: "row", justifyContent: "space-between", gap: 12, paddingVertical: 9,
                borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
                <Text style={{ fontSize: 17, fontWeight: "700", color: t.text }}>{w.lemma}</Text>
                <Text style={{ fontSize: 15, color: t.muted, flexShrink: 1, textAlign: "right" }}>{w.ru}</Text>
              </View>
            ))}
          </Card>
        ) : <Body muted>В этой теме нет отдельных слов — только фразы.</Body>}
        {!!phrases.length && <Text style={{ fontSize: 13, letterSpacing: 1, color: t.accent, fontWeight: "700", marginTop: 6 }}>ФРАЗЫ</Text>}
        {phrases.map((p) => (
          <View key={p.kt} style={{ gap: 2 }}>
            <Text style={{ fontSize: 17, fontWeight: "700", color: t.text }}>{p.kt}</Text>
            <Text style={{ fontSize: 15, color: t.muted }}>{p.ru}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
