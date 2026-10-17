/**
 * Интервальное повторение (раздел 21 ТЗ, `18-stage6-plan.md`, шаг 1). Истина — лог ответов
 * (`learn.review_events`), состояние — производное: `schedule(events)` пересчитывает его целиком,
 * поэтому события с двух устройств просто сливаются по времени (`04-offline-sync.md`), а замена
 * алгоритма — новый пересчёт того же лога без потери данных ученика.
 */

/** Оценка ответа: не знаю / трудно / хорошо / легко. */
export type Rating = 0 | 1 | 2 | 3;
export const AGAIN: Rating = 0;
export const HARD: Rating = 1;
export const GOOD: Rating = 2;
export const EASY: Rating = 3;

export interface ReviewEvent {
  /** Клиентское время ответа, ISO 8601. */
  occurred_at: string;
  rating: Rating;
  response_ms?: number | null;
  /** Ключ идемпотентности: одинаковые события с одним ключом считаются один раз. */
  client_event_id?: string;
}

/** Состояние слова у ученика — поля раздела 21 ТЗ плюс то, что нужно алгоритму. */
export interface SrsState {
  algorithm: string;
  algorithm_version: number;
  /** Дата изучения — первый ответ. */
  first_seen_at: string | null;
  last_review_at: string | null;
  /** Когда повторить; null — ещё не изучалось. */
  next_review_at: string | null;
  /** Всего повторений. */
  reviews: number;
  correct: number;
  errors: number;
  /** Сколько раз забыто после того, как было выучено. */
  lapses: number;
  /** Среднее время ответа, мс (по ответам, где оно известно). */
  avg_response_ms: number | null;
  /** По скольким ответам посчитано среднее время. */
  timed_reviews: number;
  /** Уровень запоминания 0–5: 0 — новое или забытое, 5 — интервал от трёх недель. */
  level: number;
  /** Внутреннее состояние алгоритма (у SM-2 — лёгкость, интервал, серия верных). */
  data: Record<string, number>;
}

/** Алгоритм — чистая функция «состояние + ответ → состояние». */
export interface SrsAlgorithm {
  name: string;
  version: number;
  initial(): Record<string, number>;
  /** Новое внутреннее состояние и интервал до следующего повторения, в минутах. */
  apply(data: Record<string, number>, rating: Rating): { data: Record<string, number>; interval_minutes: number };
}
