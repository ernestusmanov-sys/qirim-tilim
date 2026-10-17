/**
 * Типы упражнений MVP (раздел 18 ТЗ, `17-stage5-plan.md`). Схемы `config` (zod) живут в API — здесь
 * только имена: проверке ответа и приложению схемы не нужны, они работают с уже собранным заданием.
 * API сверяет свой список с этим на этапе компиляции (`apps/api/src/exercises/types.ts`).
 */
export const EXERCISE_TYPES = [
  "choose_translation", "choose_word", "match", "type_answer", "assemble", "find_error",
  "choose_form", "transform", "fill_blanks", "reading_question", "translate", "free_response",
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];

/** Пропуск в тексте задания («вставить слово», «выбрать форму»). */
export const BLANK = "___";
