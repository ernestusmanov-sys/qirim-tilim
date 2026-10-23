import { DictWord as CheckWord, present } from "@qirim/answer-check";
import { isDue, SrsState } from "@qirim/srs";
import type { SnapshotExercise } from "./course";
import type { DictWord } from "./dictionary";
import { assembleWordExercise, chooseExercise, LessonWord } from "./engine";

/**
 * Повторение (раздел 21 ТЗ; `18-stage6-plan.md`, шаг 6): слова, у которых подошёл срок, плюс несколько
 * новых — добавленных кнопкой «Учить», но ещё ни разу не отвеченных. Задания собираются на телефоне из
 * словаря теми же правилами, что заготовки этапа 5 (`present` из packages/answer-check): узнавание
 * («выбрать перевод») — пока слово запомнено слабо, вспоминание («написать по-крымскотатарски») — потом.
 */
export const SESSION_DUE = 15;
export const SESSION_NEW = 5;

export interface ReviewItem { sense_id: string; srs_state: SrsState; studying: boolean }

/** Что повторять сейчас: сначала давно просроченные, потом новые. */
export function pickSession(items: ReviewItem[], now = new Date()) {
  const studying = items.filter((i) => i.studying);
  const due = studying.filter((i) => isDue(i.srs_state, now))
    .sort((a, b) => Date.parse(a.srs_state.next_review_at!) - Date.parse(b.srs_state.next_review_at!))
    .slice(0, SESSION_DUE);
  const fresh = studying.filter((i) => !i.srs_state.reviews).slice(0, SESSION_NEW);
  return [...due, ...fresh];
}

/** Слово словарного пакета → форма, которую понимает `present` (в пакете — только утверждённое). */
export function toCheckWord(w: DictWord): CheckWord {
  return {
    id: w.id, lemma: w.lemma, review_status: "approved",
    senses: w.senses.map((s) => ({ id: s.id, translations: s.translations.map((t) => ({ text: t.text, kind: t.kind, language: "ru" })) })),
    variants: w.variants.map((v) => ({ text: v.text, variant_kind: v.kind, review_status: "approved" })),
  };
}

/**
 * Задание на одно значение. Неверные варианты — до трёх других слов, сначала той же части речи.
 * null — задание не собрать (нет основного перевода): такое слово в повторение не попадает.
 */
export function buildExercise(item: ReviewItem, word: DictWord, pool: DictWord[], day: string): SnapshotExercise | null {
  const recall = item.srs_state.level >= 2;
  const others = pool.filter((p) => p.id !== word.id && p.senses.some((s) => s.translations.some((t) => t.kind === "primary")));
  const samePos = others.filter((p) => p.pos && p.pos === word.pos);
  const distractors = [...samePos, ...others.filter((p) => !samePos.includes(p))].slice(0, 3);
  const words = new Map([word, ...distractors].map((w) => [w.id, toCheckWord(w)]));
  const ref = { lexeme_id: word.id, sense_id: item.sense_id };
  // Номер задания — ещё и зерно перемешивания: в один день порядок вариантов одинаковый.
  const id = `review:${item.sense_id}:${day}`;
  const p = recall
    ? present({ id, exercise_type: "type_answer", title: "", config: { direction: "ru_to_kt", word: ref, answers: [] } }, words)
    : present({ id, exercise_type: "choose_translation", title: "",
        config: { direction: "kt_to_ru", word: ref, distractors: distractors.map((d) => ({ lexeme_id: d.id })) } }, words);
  if (p.problems.length) return null;
  if (!recall && (p.task.options as string[]).length < 2) return null;
  return { id: p.id, type: p.type, title: "", task: p.task, key: p.key, trains: p.trains };
}

// ---------------------------------------------------------------- «Мои слова» и тренажёры (`21-learning-redesign.md`)

export type Segment = "new" | "learning" | "learned";

/** Новое — ещё ни разу не отвечено; выучено — уровень 5 (интервал от трёх недель); остальное — «учу». */
export function segmentOf(item: ReviewItem): Segment {
  if (!item.srs_state?.reviews) return "new";
  return item.srs_state.level >= 5 ? "learned" : "learning";
}

export type Trainer = "mixed" | "kt_ru" | "ru_kt" | "letters" | "phrases";
export const TRAINER_SIZE = 10;

/**
 * Слова для тренажёра: сначала те, у которых подошёл срок, потом самые слабые. Тренировать можно и без
 * срока, как в LinguaLeo: ответ всё равно идёт в SRS. «Смешанная» — прежнее повторение (pickSession).
 */
export function pickTrainer(items: ReviewItem[], trainer: Trainer, now = new Date()): ReviewItem[] {
  if (trainer === "mixed") return pickSession(items, now);
  const studying = items.filter((i) => i.studying);
  const due = studying.filter((i) => isDue(i.srs_state, now))
    .sort((a, b) => Date.parse(a.srs_state.next_review_at!) - Date.parse(b.srs_state.next_review_at!));
  const rest = studying.filter((i) => !due.includes(i)).sort((a, b) => (a.srs_state?.level ?? 0) - (b.srs_state?.level ?? 0));
  return [...due, ...rest].slice(0, TRAINER_SIZE);
}

/** Слово словаря → слово движка мини-уроков (то значение, которое ученик учит). */
export function toLessonWord(w: DictWord, senseId: string): LessonWord | null {
  const s = w.senses.find((x) => x.id === senseId) ?? w.senses[0];
  const ru = s?.translations.find((t) => t.kind === "primary")?.text;
  if (!s || !ru) return null;
  return { lexeme_id: w.id, sense_id: s.id, lemma: w.lemma, ru, check: toCheckWord(w) };
}

/** Задание тренажёра на одно слово; null — не собрать (нет перевода, мало вариантов, слово из нескольких частей). */
export function trainerExercise(trainer: Trainer, item: ReviewItem, word: DictWord, pool: DictWord[], day: string): SnapshotExercise | null {
  if (trainer === "mixed" || trainer === "phrases") return buildExercise(item, word, pool, day);
  const w = toLessonWord(word, item.sense_id);
  if (!w) return null;
  const others = pool.filter((p) => p.id !== word.id).map((p) => toLessonWord(p, p.senses[0]?.id ?? "")).filter((x): x is LessonWord => !!x);
  const id = `${trainer}:${item.sense_id}:${day}`;
  if (trainer === "letters") return assembleWordExercise(id, w);
  return chooseExercise(id, w, trainer === "kt_ru" ? "kt_to_ru" : "ru_to_kt", others, []);
}
