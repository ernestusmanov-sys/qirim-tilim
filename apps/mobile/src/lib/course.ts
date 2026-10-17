import { applyEvent, emptyState, GradeOutcome, ratingFor, SrsState, XP, xpForAnswer } from "@qirim/srs";

/**
 * Курс на устройстве: снимок релиза, порядок уроков, какие открыты, состояние ученика с учётом того,
 * что ещё не ушло на сервер. Чистые функции — без React и без базы, поэтому покрыты тестами.
 */

export interface SnapshotExercise {
  id: string; type: string; title: string; task: Record<string, unknown>; key: Record<string, unknown>;
  trains?: Array<{ lexeme_id: string; sense_id: string }>;
}
export type Block = { type: string; [k: string]: unknown };
export interface Lesson { id: string; title: string; goal: string | null; blocks: Block[] }
export interface Topic { title: string; goal: string | null; lessons: Lesson[] }
export interface Snapshot {
  version: number;
  course: { id: string; title: string };
  levels: Array<{ code: string; title: string | null; sections: Array<{ title: string; topics: Topic[] }> }>;
}

export interface FlatLesson { id: string; title: string; goal: string | null; level: string; section: string; topic: string; index: number }

/** Уроки в порядке курса: уровень → раздел → тема → урок. */
export function flatten(s: Snapshot): FlatLesson[] {
  const out: FlatLesson[] = [];
  for (const lv of s.levels) for (const sc of lv.sections) for (const tp of sc.topics) for (const l of tp.lessons) {
    out.push({ id: l.id, title: l.title, goal: l.goal, level: lv.code, section: sc.title, topic: tp.title, index: out.length });
  }
  return out;
}

export function findLesson(s: Snapshot, id: string): Lesson | null {
  for (const lv of s.levels) for (const sc of lv.sections) for (const tp of sc.topics) {
    const l = tp.lessons.find((x) => x.id === id);
    if (l) return l;
  }
  return null;
}

export type LessonStatus = "completed" | "in_progress" | "open" | "locked";

/**
 * Уроки по порядку (решение владельца 2026-10-17): открыт первый урок и каждый, перед которым всё
 * пройдено. Начавший с A1 (первый запуск) — уроки A0 считает пройденными для порядка, но не для XP.
 * Начатый урок открыт всегда — в том числе если в новом релизе перед ним вставили новый.
 */
export function lessonStatuses(lessons: FlatLesson[], progress: Map<string, "completed" | "in_progress">, startLevel: string | null) {
  const out = new Map<string, LessonStatus>();
  let prevDone = true;
  for (const l of lessons) {
    const p = progress.get(l.id);
    const skipped = startLevel === "A1" && l.level === "A0";
    out.set(l.id, p === "completed" ? "completed" : p === "in_progress" ? "in_progress" : prevDone || skipped ? "open" : "locked");
    prevDone = p === "completed" || skipped;
  }
  return out;
}

/** Следующий урок: первый открытый или начатый, не пройденный. */
export function nextLesson(lessons: FlatLesson[], statuses: Map<string, LessonStatus>): FlatLesson | null {
  return lessons.find((l) => statuses.get(l.id) === "in_progress" || statuses.get(l.id) === "open") ?? null;
}

// ---------------------------------------------------------------- состояние ученика

export interface PullState {
  settings: { daily_goal_xp: number; goal: string | null; start_level: string | null; time_zone: string; onboarded: boolean };
  items: Array<{ sense_id: string; srs_state: SrsState; next_review_at: string | null; studying: boolean }>;
  progress: Array<{ lesson_id: string; status: "completed" | "in_progress"; release_version: number | null }>;
  favorites: string[];
  xp: { total: number; today: number; daily_goal: number; streak: number; goal_met_today: boolean };
  achievements: Array<{ code: string; title: string }>;
}

export type PendingEvent = { kind: string; occurred_at: string; [k: string]: unknown };

export interface LearnerState {
  settings: PullState["settings"];
  progress: Map<string, "completed" | "in_progress">;
  /** Релиз, на котором урок начат (решение 10). */
  startedOn: Map<string, number>;
  favorites: Set<string>;
  xp: { total: number; today: number; daily_goal: number; streak: number };
  achievements: PullState["achievements"];
  items: PullState["items"];
}

export const DEFAULT_SETTINGS: PullState["settings"] = {
  daily_goal_xp: 20, goal: null, start_level: null, time_zone: "Europe/Simferopol", onboarded: false,
};

/**
 * Состояние для экранов: последнее с сервера плюс неотправленные события (по тем же правилам, что
 * сервер: «завершён» побеждает, настройки и избранное — последнее действие). XP — серверный плюс
 * предварительный за неотправленное; после синхронизации его заменит серверный.
 */
export function deriveState(pulled: PullState | null, pending: PendingEvent[], today: (iso: string) => string, now = new Date()): LearnerState {
  const settings = { ...DEFAULT_SETTINGS, ...(pulled?.settings ?? {}) };
  const progress = new Map<string, "completed" | "in_progress">();
  const startedOn = new Map<string, number>();
  for (const p of pulled?.progress ?? []) {
    progress.set(p.lesson_id, p.status);
    if (p.release_version) startedOn.set(p.lesson_id, p.release_version);
  }
  const favorites = new Set(pulled?.favorites ?? []);
  const items = new Map((pulled?.items ?? []).map((i) => [i.sense_id, { ...i }]));
  /** «В изучении» — как на сервере: последнее действие («учить» / «убрать» / ответ). SRS пересчитает сервер. */
  const study = (senseId: string, on: boolean) => {
    const it = items.get(senseId) ?? { sense_id: senseId, srs_state: emptyState(), next_review_at: null, studying: false };
    items.set(senseId, { ...it, studying: on });
  };
  let extraXp = 0;
  let extraToday = 0;
  const day = today(now.toISOString());
  const sorted = [...pending].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  for (const e of sorted) {
    let gained = 0;
    if (e.kind === "setting") (settings as Record<string, unknown>)[String(e.field)] = e.value;
    if (e.kind === "favorite") e.action === "add" ? favorites.add(String(e.lexeme_id)) : favorites.delete(String(e.lexeme_id));
    if (e.kind === "progress") {
      const id = String(e.lesson_id);
      const was = progress.get(id);
      if (!startedOn.has(id) && typeof e.release_version === "number") startedOn.set(id, e.release_version);
      if (e.status === "completed") {
        if (was !== "completed") gained += XP.lesson_completed;
        progress.set(id, "completed");
      } else if (!was) progress.set(id, "in_progress");
    }
    if (e.kind === "answer") {
      gained += xpForAnswer(e.outcome as GradeOutcome);
      if (e.sense_id) {
        const id = String(e.sense_id);
        study(id, true);
        // SRS — тем же applyEvent, что на сервере, поверх серверного состояния: отвеченное слово сразу
        // уходит из очереди повторения, не дожидаясь синхронизации.
        const rating = ratingFor(e.outcome as GradeOutcome, typeof e.response_ms === "number" ? e.response_ms : null);
        const it = items.get(id)!;
        if (rating !== null) {
          const base = it.srs_state?.algorithm ? it.srs_state : emptyState();
          const next = applyEvent(base, { occurred_at: e.occurred_at, rating, response_ms: (e.response_ms as number | null) ?? null });
          items.set(id, { ...it, srs_state: next, next_review_at: next.next_review_at });
        }
      }
    }
    if (e.kind === "study") study(String(e.sense_id), e.action === "add");
    extraXp += gained;
    if (today(e.occurred_at) === day) extraToday += gained;
  }
  const base = pulled?.xp ?? { total: 0, today: 0, daily_goal: settings.daily_goal_xp, streak: 0, goal_met_today: false };
  const todayXp = base.today + extraToday;
  // Цель выполнена сегодня впервые на устройстве — бонус и серия +1 (сервер посчитает так же).
  const bonus = !base.goal_met_today && todayXp >= settings.daily_goal_xp ? XP.daily_goal : 0;
  return {
    settings, progress, startedOn, favorites, achievements: pulled?.achievements ?? [], items: [...items.values()],
    xp: { total: base.total + extraXp + bonus, today: todayXp + bonus, daily_goal: settings.daily_goal_xp,
      streak: base.streak + (bonus ? 1 : 0) },
  };
}
