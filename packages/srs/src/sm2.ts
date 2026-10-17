import { AGAIN, EASY, HARD, Rating, SrsAlgorithm } from "./types";

const DAY = 24 * 60;
const MIN_EASE = 1.3;
/** Забытое слово возвращается через 10 минут — в той же сессии или в следующей. */
const RELEARN_MINUTES = 10;

/**
 * SM-2 (Возняк, 1987) с четырьмя оценками, как в распространённых вариантах: «не знаю» сбрасывает
 * серию и снижает лёгкость, «трудно» растит интервал медленно, «легко» — быстрее.
 * `data`: `ease` — лёгкость (от 1.3, начально 2.5), `interval` — последний интервал в днях,
 * `streak` — верных ответов подряд.
 */
export const sm2: SrsAlgorithm = {
  name: "sm2",
  version: 1,
  initial: () => ({ ease: 2.5, interval: 0, streak: 0 }),
  apply(data, rating: Rating) {
    let { ease, interval, streak } = data;
    if (rating === AGAIN) {
      return { data: { ease: Math.max(MIN_EASE, ease - 0.2), interval: 0, streak: 0 }, interval_minutes: RELEARN_MINUTES };
    }
    if (rating === HARD) ease = Math.max(MIN_EASE, ease - 0.15);
    if (rating === EASY) ease += 0.15;
    let days: number;
    if (streak === 0) days = rating === EASY ? 3 : 1;
    else if (streak === 1) days = rating === HARD ? 2 : rating === EASY ? 6 : 3;
    else days = rating === HARD ? interval * 1.2 : interval * ease * (rating === EASY ? 1.3 : 1);
    days = Math.max(days, interval + (streak > 0 ? 1 : 0));
    days = Math.round(days * 10) / 10;
    streak += 1;
    interval = days;
    return { data: { ease: Math.round(ease * 1000) / 1000, interval, streak }, interval_minutes: Math.round(days * DAY) };
  },
};
