import { GradeOutcome } from "./rating";

/**
 * XP, уровни, ежедневная цель и серия (раздел 36 ТЗ; `18-stage6-plan.md`, раздел 7). Считаются из
 * событий: сервер — окончательно, приложение — предварительно, тем же кодом. Правила — здесь, в
 * одном месте; поменять число — поменять константу.
 */
export const XP = {
  /** Верный ответ (основной или допустимый). */
  correct: 2,
  /** Опечатка или частично верно — половина (решение 11). */
  partial: 1,
  lesson_completed: 10,
  daily_goal: 5,
} as const;

export function xpForAnswer(outcome: GradeOutcome): number {
  if (outcome === "primary" || outcome === "accepted") return XP.correct;
  if (outcome === "typo_tolerant" || outcome === "partial") return XP.partial;
  return 0;
}

/** Уровень: чтобы перейти с уровня n на n+1, нужно 100 × n XP (2-й — со 100, 3-й — с 300, 4-й — с 600). */
export function levelForXp(total: number): { level: number; from: number; to: number } {
  let level = 1;
  let from = 0;
  while (total >= from + 100 * level) { from += 100 * level; level += 1; }
  return { level, from, to: from + 100 * level };
}

/** Календарный день события по часовому поясу ученика, `YYYY-MM-DD`. */
export function localDay(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** XP по дням ученика. */
export function xpByDay(events: Array<{ occurred_at: string; amount: number }>, timeZone: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) {
    const d = localDay(e.occurred_at, timeZone);
    out.set(d, (out.get(d) ?? 0) + e.amount);
  }
  return out;
}

function prevDay(day: string): string {
  const t = Date.parse(`${day}T12:00:00Z`) - 24 * 3600_000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Серия — дни подряд с выполненной ежедневной целью. Сегодняшний день, пока цель не выполнена, серию
 * не обрывает: считаем от вчера. Пропущенный день обнуляет (без «заморозок» в MVP).
 */
export function streak(goalDays: Set<string>, today: string): number {
  let day = goalDays.has(today) ? today : prevDay(today);
  let n = 0;
  while (goalDays.has(day)) { n += 1; day = prevDay(day); }
  return n;
}

/** Дни, в которые набрана ежедневная цель. Бонус за цель в сумму дня не входит — иначе он сам её выполнял бы. */
export function goalDays(byDay: Map<string, number>, dailyGoal: number): Set<string> {
  return new Set([...byDay].filter(([, xp]) => xp >= dailyGoal).map(([d]) => d));
}
