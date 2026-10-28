import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { buildTopicTest, partCount, passed, snapshotWords, taughtPhrases } from "@/lib/engine";
import { findTopic } from "@/lib/path";
import { Body, Button, Title } from "@/ui/kit";
import { SessionPlayer, SessionStats } from "@/ui/session";
import { Summary } from "@/ui/summary";
import { useTheme } from "@/ui/theme";

/**
 * «Проверка темы» — сдал от 80% и тема пройдена без уроков (решение владельца 2026-10-23);
 * «Повторение темы» — те же задания по пройденной теме, просто для практики.
 */
export default function TopicScreen() {
  const t = useTheme();
  const { key, mode } = useLocalSearchParams<{ key: string; mode?: string }>();
  const data = useData();
  const snap = data.snapshot;
  const found = useMemo(() => (snap ? findTopic(snap, key) : null), [snap, key]);
  const [seed] = useState(() => `${key}:${Date.now()}`);
  const steps = useMemo(() => (found && snap ? buildTopicTest(found.topic.lessons, snapshotWords(snap), seed, (l) => taughtPhrases(snap, l)) : []), [found, snap, seed]);
  const [result, setResult] = useState<{ stats: SessionStats; ok: boolean } | null>(null);
  const isTest = mode !== "review";

  const finish = useCallback(async (stats: SessionStats) => {
    const ok = passed(stats.right, stats.total);
    if (isTest && ok && found && snap) {
      for (const l of found.topic.lessons) {
        if (data.state?.progress.get(l.id) === "completed") continue;
        await data.record({ kind: "progress", lesson_id: l.id, release_version: snap.version, status: "completed" });
        await data.markPart(l.id, partCount(l));
      }
    }
    setResult({ stats, ok });
    void data.sync();
  }, [isTest, found, snap, data]);

  if (!found || !snap) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14 }}>
        <Title>Тема не найдена</Title>
        <Button title="К курсу" onPress={() => router.replace("/course")} />
      </SafeAreaView>
    );
  }
  if (result) {
    const heading = !isTest ? "Повторение закончено" : result.ok ? "Тема сдана" : "Пока не сдано";
    const note = !isTest ? undefined : result.ok ? "Уроки темы отмечены пройденными — можно идти дальше."
      : `Нужно от 80% верных. Пройдите уроки темы — слова запомнятся, и проверка получится.`;
    return <Summary heading={heading} subtitle={found.topic.title} stats={result.stats} note={note} onDone={() => router.replace("/course")} />;
  }
  if (!steps.length) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14 }}>
        <Title>{found.topic.title}</Title>
        <Body muted>В этой теме нет слов для проверки.</Body>
        <Button title="К курсу" onPress={() => router.replace("/course")} />
      </SafeAreaView>
    );
  }
  return <SessionPlayer steps={steps} requeue={false} source={isTest ? "lesson" : "review"} releaseVersion={snap.version}
    onClose={() => router.back()} onFinish={(s) => void finish(s)} />;
}
