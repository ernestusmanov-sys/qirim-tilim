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

/** Самая длинная серия за всё время (для достижения «неделя подряд»). */
export function longestStreak(goalDaysSet: Set<string>): number {
  let best = 0;
  for (const d of goalDaysSet) {
    if (goalDaysSet.has(prevDay(d))) continue;          // не начало серии
    let n = 0;
    let day = d;
    while (goalDaysSet.has(day)) { n += 1; day = nextDay(day); }
    best = Math.max(best, n);
  }
  return best;
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + 24 * 3600_000).toISOString().slice(0, 10);
}

export interface XpSummary {
  total: number;
  today: number;
  daily_goal: number;
  goal_met_today: boolean;
  level: { level: number; from: number; to: number };
  streak: number;
  longest_streak: number;
  /** XP по дням (вместе с бонусом за цель), `YYYY-MM-DD` → XP. */
  by_day: Record<string, number>;
}

/**
 * Всё про XP из событий: ответы (по результату проверки), первое прохождение каждого урока, бонус за
 * выполненную ежедневную цель. Одинаково на сервере и в приложении — так XP с двух устройств не
 * задваивается и не расходится.
 */
export function summarizeXp(input: {
  answers: Array<{ occurred_at: string; outcome: GradeOutcome }>;
  /** Первое прохождение урока — по одному событию на урок. */
  completions: Array<{ occurred_at: string }>;
  dailyGoal: number;
  timeZone: string;
  now?: Date;
}): XpSummary {
  const earned = [
    ...input.answers.map((a) => ({ occurred_at: a.occurred_at, amount: xpForAnswer(a.outcome) })),
    ...input.completions.map((c) => ({ occurred_at: c.occurred_at, amount: XP.lesson_completed })),
  ].filter((e) => e.amount > 0);
  const byDay = xpByDay(earned, input.timeZone);
  const days = goalDays(byDay, input.dailyGoal);
  for (const d of days) byDay.set(d, (byDay.get(d) ?? 0) + XP.daily_goal);
  const today = localDay((input.now ?? new Date()).toISOString(), input.timeZone);
  const total = [...byDay.values()].reduce((a, b) => a + b, 0);
  return {
    total, today: byDay.get(today) ?? 0, daily_goal: input.dailyGoal, goal_met_today: days.has(today),
    level: levelForXp(total), streak: streak(days, today), longest_streak: longestStreak(days),
    by_day: Object.fromEntries([...byDay].sort(([a], [b]) => a.localeCompare(b))),
  };
}
