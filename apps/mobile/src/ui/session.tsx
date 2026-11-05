import type { Grade } from "@qirim/answer-check";
import { GradeOutcome, xpForAnswer } from "@qirim/srs";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, ScrollView, View } from "react-native";
import { Text } from "./text";
import { SafeAreaView } from "react-native-safe-area-context";
import { answerEvents } from "@/lib/answers";
import { useData } from "@/lib/data";
import type { Step } from "@/lib/engine";
import { BlockView } from "./blocks";
import { ExerciseView } from "./exercise";
import { Button, column } from "./kit";
import { useTheme } from "./theme";

const AUTO_NEXT_RIGHT_MS = 600;
const AUTO_NEXT_WRONG_MS = 1500;

export interface SessionStats { right: number; total: number; xp: number; ms: number }

/**
 * Проигрыватель мини-урока, проверки темы и тренировки (`21-learning-redesign.md`): полоса прогресса,
 * «N подряд верно», плашка с ответом снизу. В уроке ошибка возвращает задание в конец (один раз);
 * в проверке темы — нет. Каждый ответ — события для SRS и XP, как раньше.
 */
export function SessionPlayer({ steps, requeue, source, lessonId, releaseVersion, onClose, onFinish }: {
  steps: Step[]; requeue: boolean; source: "lesson" | "review"; lessonId?: string; releaseVersion?: number;
  onClose(): void; onFinish(stats: SessionStats): void;
}) {
  const t = useTheme();
  const data = useData();
  const [queue, setQueue] = useState<Array<Step & { again?: boolean }>>(steps);
  const [i, setI] = useState(0);
  const [result, setResult] = useState<Grade | null>(null);
  const [combo, setCombo] = useState(0);
  const stats = useRef<SessionStats>({ right: 0, total: 0, xp: 0, ms: 0 });
  const seen = useRef(new Set<string>());
  const started = useRef(Date.now());
  const finished = useRef(false);
  const slide = useRef(new Animated.Value(0)).current;
  const reduceMotion = useRef(false);
  useEffect(() => { void AccessibilityInfo.isReduceMotionEnabled().then((v) => { reduceMotion.current = v; }); }, []);

  /** Задание с вариантами проверено по нажатию: плашки и «Дальше» нет, переход сам (владелец 2026-11-05). */
  const [auto, setAuto] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const step = queue[i];
  const exercises = queue.filter((s) => s.kind === "exercise").length;
  const doneExercises = queue.slice(0, i).filter((s) => s.kind === "exercise").length + (result ? 1 : 0);

  useEffect(() => {
    if (i < queue.length || finished.current) return;
    finished.current = true;
    onFinish({ ...stats.current, ms: Date.now() - started.current });
  }, [i, queue.length, onFinish]);

  if (!step) return <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} />;

  async function onGraded(g: Grade, ms: number, text: string | null, instant: boolean) {
    if (step.kind !== "exercise") return;
    setResult(g);
    setAuto(instant);
    // Верно — дальше почти сразу; неверно — подольше, чтобы успеть увидеть верный вариант (он зелёный).
    if (instant) timer.current = setTimeout(() => { timer.current = null; setResult(null); setAuto(false); setI((x) => x + 1); },
      g.correct ? AUTO_NEXT_RIGHT_MS : AUTO_NEXT_WRONG_MS);
    slide.setValue(reduceMotion.current ? 1 : 0);
    if (!reduceMotion.current) Animated.spring(slide, { toValue: 1, useNativeDriver: true, friction: 7 }).start();
    const ex = step.exercise;
    const first = !seen.current.has(ex.id);
    seen.current.add(ex.id);
    if (first) { stats.current.total += 1; if (g.correct) stats.current.right += 1; }
    setCombo((c) => (g.correct ? c + 1 : 0));
    if (!g.correct && requeue && !step.again) setQueue((q) => [...q, { kind: "exercise", exercise: ex, again: true }]);
    const events = answerEvents({ exercise: ex, outcome: g.outcome as GradeOutcome, responseMs: ms, answer: text, source, lessonId, releaseVersion });
    stats.current.xp += events.reduce((a, e) => a + xpForAnswer(e.outcome as GradeOutcome), 0);
    await data.record(events);
  }

  const next = () => { setResult(null); setI(i + 1); };
  const wrong = !!result && !result.correct;
  const tone = !result ? t.ok : result.correct ? (result.outcome === "typo_tolerant" ? t.accent : t.ok) : t.danger;
  const soft = !result ? t.okSoft : result.correct ? (result.outcome === "typo_tolerant" ? t.accentSoft : t.okSoft) : t.dangerSoft;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={[{ paddingHorizontal: 20, paddingTop: 8, gap: 6 }, column]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text accessibilityRole="button" accessibilityLabel="Закрыть" onPress={onClose} style={{ fontSize: 22, color: t.muted, paddingRight: 4 }}>✕</Text>
          <View style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: t.border, overflow: "hidden" }}>
            <View style={{ width: `${(doneExercises / Math.max(exercises, 1)) * 100}%`, height: "100%", backgroundColor: t.ok, borderRadius: 6 }} />
          </View>
        </View>
        {combo >= 3 && <Text style={{ color: t.accent, fontWeight: "700", fontSize: 13 }}>{combo} подряд верно</Text>}
      </View>
      <ScrollView contentContainerStyle={[{ padding: 20, gap: 16, flexGrow: 1 }, column]} keyboardShouldPersistTaps="handled">
        {step.kind === "info" ? (
          <>
            <BlockView block={step.block} />
            <View style={{ flex: 1 }} />
            <Button title="Дальше" onPress={next} />
          </>
        ) : (
          <>
            <ExerciseView key={`${i}:${step.exercise.id}`} exercise={step.exercise} hideResult
              above={step.again ? <Text style={{ color: t.danger, fontWeight: "700", fontSize: 12, letterSpacing: 0.6 }}>ОШИБКА — ЕЩЁ РАЗ</Text>
                : step.intro ? <Text style={{ color: t.accent, fontWeight: "700", fontSize: 12, letterSpacing: 0.8 }}>◆ {step.intro.what === "word" ? "НОВОЕ СЛОВО" : "НОВАЯ ФРАЗА"}</Text>
                : undefined}
              promptNode={step.intro && !step.again ? (
                <View style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14, gap: 2 }}>
                  {/* золотая черта под новым словом, как на макете (пунктир на Android рисуется рваным) */}
                  <View style={{ alignSelf: "flex-start", borderBottomWidth: 2, borderBottomColor: t.accent, paddingBottom: 1 }}>
                    <Text style={{ fontSize: step.intro.what === "word" ? 28 : 22, fontWeight: "700", color: t.text }}>{step.intro.lemma}</Text>
                  </View>
                  <Text style={{ fontSize: 15, color: t.muted }}>{step.intro.ru}</Text>
                </View>
              ) : undefined}
              onGraded={(g, _r, ms, text, instant) => void onGraded(g, ms, text, instant)} />
          </>
        )}
      </ScrollView>
      {result && !auto && (
        <Animated.View style={{ backgroundColor: soft, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }) }] }}>
          <View style={[{ padding: 20, gap: 8 }, column]}>
            <Text style={{ fontSize: 19, fontWeight: "800", color: tone }}>{title(result)}</Text>
            {!!result.expected && result.outcome !== "primary" && (
              <Text style={{ fontSize: 16, color: tone }}>Правильно: <Text style={{ fontWeight: "700" }}>{result.expected}</Text></Text>
            )}
            {!!result.hint && <Text style={{ fontSize: 15, color: tone }}>{result.hint}</Text>}
            {wrong && requeue && step.kind === "exercise" && !step.again && <Text style={{ fontSize: 14, color: tone }}>Это задание будет ещё раз в конце урока</Text>}
            <Button title="ДАЛЬШЕ" color={tone} onPress={next} />
          </View>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

function title(g: Grade) {
  switch (g.outcome) {
    case "primary": return "Верно!";
    case "accepted": return "Верно — это тоже правильный вариант";
    case "typo_tolerant": return "Почти: опечатка";
    case "partial": return "Частично верно";
    case "wrong_form": return "Не та форма";
    case "submitted": return "Ответ сохранён для преподавателя";
    default: return "Неверно";
  }
}
