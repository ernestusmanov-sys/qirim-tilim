import type { GradeOutcome } from "@qirim/srs";
import type { SnapshotExercise } from "./course";
import type { NewEvent } from "./sync";

/**
 * Ответ на упражнение → события для /sync/push. Ответ идёт в SRS каждого значения, которое
 * упражнение тренирует (`trains` в снимке релиза); у упражнения не по словарю (формы, перевод
 * предложения) — одно событие без значения: оно даёт XP и аналитику, но не SRS. Оценку для SRS считает
 * сервер из результата проверки.
 */
export function answerEvents(input: {
  exercise: SnapshotExercise; outcome: GradeOutcome; responseMs: number; answer: string | null;
  source: "lesson" | "review"; lessonId?: string; releaseVersion?: number;
}): NewEvent[] {
  const base = {
    kind: "answer" as const, source: input.source, exercise_id: input.exercise.id, exercise_type: input.exercise.type,
    lesson_id: input.lessonId ?? null, release_version: input.releaseVersion ?? null, outcome: input.outcome,
    response_ms: Math.max(0, Math.min(Math.round(input.responseMs), 86_400_000)),
    answer: input.answer ? input.answer.slice(0, 4000) : null,
  };
  const senses = input.exercise.trains ?? [];
  if (!senses.length) return [{ ...base, sense_id: null }];
  return senses.map((s) => ({ ...base, sense_id: s.sense_id }));
}
