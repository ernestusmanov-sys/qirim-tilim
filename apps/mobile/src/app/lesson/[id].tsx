import type { Grade, Response } from "@qirim/answer-check";
import { GradeOutcome, XP, xpForAnswer } from "@qirim/srs";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { answerEvents } from "@/lib/answers";
import { findLesson, flatten, Lesson, lessonStatuses, SnapshotExercise, Snapshot } from "@/lib/course";
import { useData } from "@/lib/data";
import { BlockView } from "@/ui/blocks";
import { ExerciseView } from "@/ui/exercise";
import { Body, Button, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/**
 * Урок: блоки по одному на экран, упражнения проверяются на телефоне. Начало и конец урока — события
 * прогресса с версией релиза (решение 10: урок доходится на релизе, где начат); каждый ответ — событие
 * для SRS и XP. Уроки — по порядку (решение владельца 2026-10-17): закрытый урок не открывается.
 */
export default function LessonScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [step, setStep] = useState(0);
  const [graded, setGraded] = useState<Record<number, boolean>>({});
  const [earned, setEarned] = useState(0);
  const [done, setDone] = useState(false);
  const started = useRef(false);

  // Версия: та, на которой урок начат, если она есть на телефоне; иначе последняя.
  const startedOn = data.state?.startedOn.get(id);
  useEffect(() => {
    (async () => setSnap((startedOn ? await data.release(startedOn) : null) ?? data.snapshot))();
  }, [startedOn, data]);

  const lesson: Lesson | null = useMemo(() => (snap ? findLesson(snap, id) : null), [snap, id]);
  const status = useMemo(() => {
    if (!data.snapshot || !data.state) return null;
    return lessonStatuses(flatten(data.snapshot), data.state.progress, data.state.settings.start_level).get(id) ?? null;
  }, [data.snapshot, data.state, id]);
  const wasCompleted = useRef<boolean | null>(null);
  if (wasCompleted.current === null && status) wasCompleted.current = status === "completed";

  useEffect(() => {
    if (!lesson || !snap || started.current || status === "locked" || !status) return;
    started.current = true;
    if (status !== "completed" && status !== "in_progress") {
      void data.record({ kind: "progress", lesson_id: lesson.id, release_version: snap.version, status: "in_progress" });
    }
  }, [lesson, snap, status, data]);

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
        <Body muted>Его убрали из курса или он ещё не скачан. Обновите курс на вкладке «Курс».</Body>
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

  const blocks = lesson.blocks;
  const block = blocks[step];
  const isExercise = block?.type === "exercise";
  const canNext = !isExercise || graded[step];

  async function onGraded(i: number, ex: SnapshotExercise, g: Grade, _r: Response, ms: number, text: string | null) {
    setGraded((x) => ({ ...x, [i]: true }));
    const events = answerEvents({ exercise: ex, outcome: g.outcome as GradeOutcome, responseMs: ms, answer: text,
      source: "lesson", lessonId: lesson!.id, releaseVersion: snap!.version });
    setEarned((e) => e + events.reduce((a, ev) => a + xpForAnswer(ev.outcome as GradeOutcome), 0));
    for (const ev of events) await data.record(ev);
  }

  async function finish() {
    await data.record({ kind: "progress", lesson_id: lesson!.id, release_version: snap!.version, status: "completed" });
    if (!wasCompleted.current) setEarned((e) => e + XP.lesson_completed);
    setDone(true);
    void data.sync();
  }

  if (done) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 16, justifyContent: "center" }}>
        <Text style={{ fontSize: 13, letterSpacing: 1, color: t.accent, fontWeight: "700" }}>УРОК ПРОЙДЕН</Text>
        <Title>{lesson.title}</Title>
        {!!lesson.goal && <Body>Теперь вы: {lesson.goal}</Body>}
        <Body>+{earned} XP</Body>
        {data.state && <Body muted>Сегодня {data.state.xp.today} из {data.state.xp.daily_goal} XP</Body>}
        <Button title="К курсу" onPress={() => router.replace("/course")} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ paddingHorizontal: 20, paddingTop: 8, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text accessibilityRole="button" onPress={() => router.back()} style={{ fontSize: 22, color: t.muted, paddingRight: 4 }}>✕</Text>
          <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: t.border, overflow: "hidden" }}>
            <View style={{ width: `${(step / Math.max(blocks.length, 1)) * 100}%`, height: "100%", backgroundColor: t.primary }} />
          </View>
          <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }}>{Math.min(step + 1, blocks.length)} / {blocks.length}</Text>
        </View>
        {step === 0 && <Title>{lesson.title}</Title>}
        {step === 0 && !!lesson.goal && <Body muted>Цель: {lesson.goal}</Body>}
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        {block && (isExercise
          ? <ExerciseView key={`${lesson.id}:${step}`} exercise={(block as unknown as { exercise: SnapshotExercise }).exercise}
              onGraded={(g, r, ms, text) => void onGraded(step, (block as unknown as { exercise: SnapshotExercise }).exercise, g, r, ms, text)} />
          : <BlockView block={block} />)}
        <View style={{ flex: 1 }} />
        {canNext && <Button title={step < blocks.length - 1 ? "Дальше" : "Завершить урок"}
          onPress={() => (step < blocks.length - 1 ? setStep(step + 1) : void finish())} />}
      </ScrollView>
    </SafeAreaView>
  );
}
