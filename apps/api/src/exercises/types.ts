import { BLANK, ExerciseType as SharedType } from "@qirim/answer-check";
import { z } from "zod";

/**
 * Типы упражнений (этап 5, шаг 1; раздел 18 ТЗ; 17-stage5-plan.md). У каждого — схема `config`,
 * версия схемы — `schema_version` (сейчас 1). Крымскотатарский текст — только кириллица (решение
 * владельца 9). Словарные типы хранят только ссылки на слово и значение: слово, переводы и
 * принимаемые ответы берутся из утверждённого словаря (раздел 11 ТЗ), не перепечатываются.
 * Остальные типы пишет автор — их крымскотатарский текст проверяется вместе с уроком (раздел 42).
 */

export const SCHEMA_VERSION = 1;

const Kt = z.string().trim().max(2000);
const Ru = z.string().trim().max(4000);
const Uuid = z.string().uuid();
export { BLANK };

/** Принимаемый ответ (раздел 20 ТЗ): основной, допустимый, дополнительный (принимается, не
 * показывается), недопустимый (с подсказкой, почему нет). */
export const Answer = z.object({
  kind: z.enum(["primary", "accepted", "extra", "rejected"]),
  value: Kt.min(1, "Пустой ответ"),
  hint: Ru.nullish(),
});
export type AnswerT = z.infer<typeof Answer>;

const Answers = z.array(Answer).max(40)
  .refine((a) => a.filter((x) => x.kind === "primary").length === 1, "Нужен ровно один основной ответ");
/** Дополнительные ответы автора к словарным (основной даёт словарь) — основного здесь нет. */
const ExtraAnswers = z.array(Answer.refine((a) => a.kind !== "primary", "Основной ответ берётся из словаря")).max(40).default([]);

const Word = z.object({ lexeme_id: Uuid, sense_id: Uuid.nullish() });
const Direction = z.enum(["ru_to_kt", "kt_to_ru"]);
const Source = z.object({ kind: z.enum(["library", "source_entry"]), ref: z.string().max(200), label: z.string().trim().max(500) }).nullish();

export const EXERCISE_CONFIG = {
  // ---------------------------------------------------------------- словарь
  choose_translation: z.object({
    direction: Direction,
    word: Word,
    distractors: z.array(Word).min(2, "Нужно хотя бы 2 неверных варианта").max(5),
  }),
  choose_word: z.object({
    media_id: Uuid,
    word: Word,
    distractors: z.array(Word).min(2, "Нужно хотя бы 2 неверных варианта").max(5),
  }),
  match: z.object({
    pairs: z.array(Word).min(3, "Нужно хотя бы 3 пары").max(8),
  }),
  type_answer: z.object({
    direction: Direction,
    word: Word,
    answers: ExtraAnswers,
  }),
  assemble: z.object({
    word: Word,
    unit: z.enum(["letter", "syllable"]),
    /** Слоги — если автор делит слово сам (орфоэпический словарь подсказывает деление). */
    units: z.array(Kt.min(1)).max(20).default([]),
  }),
  find_error: z.object({
    sentence: Kt.min(1, "Нужно предложение"),
    /** Номер слова с ошибкой (с 0) в предложении, разделённом по пробелам. */
    error_index: z.number().int().min(0),
    correction: Kt.min(1, "Нужно правильное слово"),
    explanation: Ru.default(""),
    source: Source,
  }).refine((c) => c.error_index < c.sentence.split(/\s+/).filter(Boolean).length, "Номер слова с ошибкой больше, чем слов в предложении"),
  // ---------------------------------------------------------------- грамматика
  choose_form: z.object({
    prompt_ru: Ru.default(""),
    sentence: Kt.min(1, "Нужно предложение").refine((s) => s.includes(BLANK), `Отметьте место пропуска знаком ${BLANK}`),
    correct: Kt.min(1, "Нужен правильный вариант"),
    distractors: z.array(Kt.min(1)).min(1, "Нужен хотя бы один неверный вариант").max(5),
    explanation: Ru.default(""),
    grammar_topic_id: Uuid.nullish(),
  }),
  transform: z.object({
    prompt_ru: Ru.min(1, "Нужно задание: «поставьте во множественное число»"),
    source_form: Kt.min(1, "Нужна исходная форма"),
    answers: Answers,
    grammar_topic_id: Uuid.nullish(),
  }),
  fill_blanks: z.object({
    prompt_ru: Ru.default(""),
    text: Kt.min(1, "Нужен текст").refine((s) => s.includes(BLANK), `Отметьте пропуски знаком ${BLANK}`),
    blanks: z.array(z.object({ answers: Answers })).min(1).max(10),
    grammar_topic_id: Uuid.nullish(),
  }).refine((c) => c.text.split(BLANK).length - 1 === c.blanks.length, "Пропусков в тексте столько же, сколько ответов"),
  // ---------------------------------------------------------------- чтение
  reading_question: z.object({
    /** Текст — блок «чтение» этого урока; или свой короткий текст. */
    reading_block_id: Uuid.nullish(),
    text: Kt.default(""),
    question: z.string().trim().min(1, "Нужен вопрос").max(1000),
    correct: z.string().trim().min(1, "Нужен правильный ответ").max(1000),
    distractors: z.array(z.string().trim().min(1).max(1000)).min(1, "Нужен хотя бы один неверный ответ").max(5),
  }).refine((c) => c.reading_block_id || c.text, "Нужен текст: блок «чтение» урока или свой"),
  // ---------------------------------------------------------------- перевод
  translate: z.object({
    direction: Direction,
    source: z.string().trim().min(1, "Нужно предложение для перевода").max(2000),
    answers: Answers,
  }),
  // ---------------------------------------------------------------- письмо
  free_response: z.object({
    prompt: Ru.min(1, "Нужно задание"),
    min_length: z.number().int().min(0).max(2000).default(0),
  }),
} as const;

export type ExerciseType = keyof typeof EXERCISE_CONFIG;
export const EXERCISE_TYPES = Object.keys(EXERCISE_CONFIG) as ExerciseType[];

/** Список типов совпадает с общим пакетом (`packages/answer-check`): лишний или пропущенный тип —
 * ошибка компиляции, а не расхождение между проверкой в API и в приложении. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const sameTypes: Same<ExerciseType, SharedType> = true;
void sameTypes;

/** Пустые заготовки: «Добавить упражнение» создаёт её, автор заполняет. */
export const EMPTY_CONFIG: Record<ExerciseType, unknown> = {
  choose_translation: { direction: "kt_to_ru", word: null, distractors: [] },
  choose_word: { media_id: null, word: null, distractors: [] },
  match: { pairs: [] },
  type_answer: { direction: "ru_to_kt", word: null, answers: [] },
  assemble: { word: null, unit: "letter", units: [] },
  find_error: { sentence: "", error_index: 0, correction: "", explanation: "" },
  choose_form: { prompt_ru: "", sentence: "", correct: "", distractors: [], explanation: "" },
  transform: { prompt_ru: "", source_form: "", answers: [] },
  fill_blanks: { prompt_ru: "", text: "", blanks: [] },
  reading_question: { reading_block_id: null, text: "", question: "", correct: "", distractors: [] },
  translate: { direction: "kt_to_ru", source: "", answers: [] },
  free_response: { prompt: "", min_length: 0 },
};

/** Словарные типы — ссылаются на слова; их слова должны быть утверждены к релизу. */
export const WORD_TYPES: ExerciseType[] = ["choose_translation", "choose_word", "match", "type_answer", "assemble"];

export function parseConfig(type: ExerciseType, config: unknown): { ok: true; config: Record<string, unknown> } | { ok: false; errors: string[] } {
  const r = EXERCISE_CONFIG[type].safeParse(config);
  if (r.success) return { ok: true, config: r.data as Record<string, unknown> };
  return { ok: false, errors: [...new Set(r.error.issues.map((i) => i.message))] };
}

/** Все ссылки на слова в config: само слово, дистракторы, пары. */
export function wordRefs(type: ExerciseType, config: Record<string, unknown>): Array<{ lexeme_id: string; sense_id?: string | null }> {
  if (!WORD_TYPES.includes(type)) return [];
  const out: Array<{ lexeme_id: string; sense_id?: string | null }> = [];
  const add = (w: unknown) => { if (w && typeof w === "object" && "lexeme_id" in w && (w as { lexeme_id?: unknown }).lexeme_id) out.push(w as { lexeme_id: string }); };
  add(config.word);
  for (const w of (config.distractors as unknown[]) ?? []) add(w);
  for (const w of (config.pairs as unknown[]) ?? []) add(w);
  return out;
}
