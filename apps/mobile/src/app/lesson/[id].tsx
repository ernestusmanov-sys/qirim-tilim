import { XP } from "@qirim/srs";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { findLesson, flatten, Lesson, lessonStatuses, Snapshot } from "@/lib/course";
import { useData } from "@/lib/data";
import { buildPart, planLesson, snapshotWords, taughtPhrases } from "@/lib/engine";
import { Body, Button, Title } from "@/ui/kit";
import { SessionPlayer, SessionStats } from "@/ui/session";
import { Summary } from "@/ui/summary";
import { useTheme } from "@/ui/theme";

/**
 * Мини-урок — одна часть урока курса (`21-learning-redesign.md`): задания собирает телефон, новые слова
 * вводятся прямо в заданиях, ошибки возвращаются в конце. Начало и конец урока — события прогресса с
 * версией релиза; урок — всегда на последней версии курса (владелец 2026-10-23); «пройден» — после последней
 * части. Уроки по порядку (решение 2026-10-17).
 */
export default function LessonScreen() {
  const t = useTheme();
  const { id, part: partParam } = useLocalSearchParams<{ id: string; part?: string }>();
  const data = useData();
  const [result, setResult] = useState<{ stats: SessionStats; bonus: number; lessonDone: boolean; added: number } | null>(null);
  const started = useRef(false);

  // Версия — всегда последняя на телефоне (владелец 2026-10-23, вместо решения 10: мини-урок короткий, исправления
  // курса видны сразу и в начатом уроке). Фиксируется при открытии: синхронизация посреди урока его не меняет.
  const [snap, setSnap] = useState<Snapshot | null>(data.snapshot);
  useEffect(() => { if (!snap && data.snapshot) setSnap(data.snapshot); }, [snap, data.snapshot]);

  const lesson: Lesson | null = useMemo(() => (snap ? findLesson(snap, id) : null), [snap, id]);
  const status = useMemo(() => {
    if (!data.snapshot || !data.state) return null;
    return lessonStatuses(flatten(data.snapshot), data.state.progress, data.state.settings.start_level).get(id) ?? null;
  }, [data.snapshot, data.state, id]);
  const phrases = useMemo(() => (lesson && snap ? taughtPhrases(snap, lesson) : []), [lesson, snap]);
  const plan = useMemo(() => (lesson ? planLesson(lesson, phrases) : []), [lesson, phrases]);
  const total = plan.length;
  // Часть фиксируется при открытии: после её прохождения счётчик меняется, а экран итога должен остаться.
  const fixed = useRef<{ part: number; replay: boolean; wasCompleted: boolean } | null>(null);
  if (!fixed.current && status && total) {
    const done = status === "completed" ? total : Math.min(data.partsDone[id] ?? 0, total - 1);
    const asked = partParam !== undefined ? Number(partParam) : done;
    const part = Number.isFinite(asked) ? Math.max(0, Math.min(asked, done, total - 1)) : done;
    fixed.current = { part, replay: part < done, wasCompleted: status === "completed" };
  }
  const part = fixed.current?.part ?? 0;
  const steps = useMemo(() => (lesson && snap ? buildPart(lesson, part, snapshotWords(snap), phrases) : []), [lesson, snap, part, phrases]);

  useEffect(() => {
    if (!lesson || !snap || started.current || status === "locked" || !status) return;
    started.current = true;
    if (status !== "completed" && status !== "in_progress") {
      void data.record({ kind: "progress", lesson_id: lesson.id, release_version: snap.version, status: "in_progress" });
    }
  }, [lesson, snap, status, data]);

  const finish = useCallback(async (stats: SessionStats) => {
    const f = fixed.current!;
    const added = f.replay ? 0 : plan[f.part]?.words.length ?? 0;
    const last = f.part + 1 >= total;
    let bonus = 0;
    if (!f.replay) {
      if (last) {
        await data.record({ kind: "progress", lesson_id: lesson!.id, release_version: snap!.version, status: "completed" });
        if (!f.wasCompleted) bonus = XP.lesson_completed;
      }
      await data.markPart(lesson!.id, f.part + 1);
    }
    setResult({ stats, bonus, lessonDone: last && !f.replay, added });
    void data.sync();
  }, [data, lesson, snap, plan, total]);

  if (!snap || !status) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: "center", alignItems: "center", padding: 20, gap: 14 }}>
        <ActivityIndicator color={t.primary} />
        <Body muted>{data.syncing ? "Скачиваем курс…" : "Курс ещё не скачан. Нужен интернет."}</Body>
        {!data.syncing && <Button title="Скачать" onPress={data.sync} />}
        {data.syncError && <Body muted>{data.syncError}</Body>}
        <Button kind="plain" title="К курсу" onPress={() => router.replace("/course")} />
      </SafeAreaView>
    );
  }
  if (!lesson) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14 }}>
        <Title>Урок не найден</Title>
        <Body muted>Его убрали из курса или он ещё не скачан. Обновите курс на вкладке «Учёба».</Body>
        <Button title="К курсу" onPress={() => router.replace("/course")} />
      </SafeAreaView>
    );
  }
  if (status === "locked") {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14 }}>
        <Title>{lesson.title}</Title>
        <Body muted>Этот урок откроется, когда будет пройден предыдущий.</Body>
        <Button title="К курсу" onPress={() => router.replace("/course")} />
      </SafeAreaView>
    );
  }
  if (result) {
    return (
      <Summary heading={result.lessonDone ? "Урок пройден" : "Часть пройдена"} subtitle={`${lesson.title} · ${part + 1} из ${total}`}
        stats={result.stats} bonusXp={result.bonus} added={result.added}
        note={result.lessonDone && lesson.goal ? `Теперь вы: ${lesson.goal}` : undefined}
        onDone={() => router.replace("/course")} />
    );
  }
  if (!steps.length) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14 }}>
        <Title>{lesson.title}</Title>
        <Body muted>В этой части пока нет заданий.</Body>
        <Button title="Отметить пройденной" onPress={() => void finish({ right: 0, total: 0, xp: 0, ms: 0 })} />
      </SafeAreaView>
    );
  }
  return (
    <SessionPlayer key={`${lesson.id}:${part}`} steps={steps} requeue source="lesson" lessonId={lesson.id} releaseVersion={snap.version}
      onClose={() => router.back()} onFinish={(s) => void finish(s)} />
  );
}
