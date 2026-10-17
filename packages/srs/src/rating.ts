import { AGAIN, EASY, GOOD, HARD, Rating } from "./types";

/** Результат проверки ответа (`@qirim/answer-check`: `Outcome` и итог `grade`). */
export type GradeOutcome =
  | "primary" | "accepted" | "typo_tolerant" | "wrong_form" | "rejected" | "empty" | "partial" | "submitted";

/** Верный ответ быстрее этого — «легко». */
export const EASY_MS = 3000;

/**
 * Оценка для SRS по результату проверки. Опечатка — «трудно»: решение владельца 11 (не полностью
 * верно). Частично верное (часть пар, часть пропусков) — тоже «трудно». Свободный ответ без
 * автопроверки (`submitted`) в SRS не идёт — `null`.
 */
export function ratingFor(outcome: GradeOutcome, responseMs?: number | null): Rating | null {
  switch (outcome) {
    case "primary":
    case "accepted":
      return responseMs != null && responseMs >= 0 && responseMs < EASY_MS ? EASY : GOOD;
    case "typo_tolerant":
    case "partial":
      return HARD;
    case "wrong_form":
    case "rejected":
    case "empty":
      return AGAIN;
    case "submitted":
      return null;
  }
}
