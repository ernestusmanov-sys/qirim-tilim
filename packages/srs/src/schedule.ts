import { sm2 } from "./sm2";
import { ReviewEvent, SrsAlgorithm, SrsState } from "./types";

export const DEFAULT_ALGORITHM = sm2;

/** Уровень запоминания по интервалу: 1 — меньше дня, 2 — до 3 дней, 3 — до недели, 4 — до трёх недель, 5 — дальше. */
export function levelFor(intervalMinutes: number): number {
  const days = intervalMinutes / (24 * 60);
  if (intervalMinutes <= 0) return 0;
  if (days < 1) return 1;
  if (days < 3) return 2;
  if (days < 7) return 3;
  if (days < 21) return 4;
  return 5;
}

export function emptyState(algo: SrsAlgorithm = DEFAULT_ALGORITHM): SrsState {
  return {
    algorithm: algo.name, algorithm_version: algo.version, first_seen_at: null, last_review_at: null,
    next_review_at: null, reviews: 0, correct: 0, errors: 0, lapses: 0, avg_response_ms: null, timed_reviews: 0, level: 0,
    data: algo.initial(),
  };
}

/** Порядок событий: по клиентскому времени, при равенстве — по ключу (одинаково на сервере и в приложении). */
export function orderEvents(events: ReviewEvent[]): ReviewEvent[] {
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    if (!e.client_event_id) return true;
    if (seen.has(e.client_event_id)) return false;
    seen.add(e.client_event_id);
    return true;
  });
  return unique.sort((a, b) => {
    const t = Date.parse(a.occurred_at) - Date.parse(b.occurred_at);
    return t !== 0 ? t : (a.client_event_id ?? "").localeCompare(b.client_event_id ?? "");
  });
}

/** Один ответ поверх состояния. */
export function applyEvent(state: SrsState, e: ReviewEvent, algo: SrsAlgorithm = DEFAULT_ALGORITHM): SrsState {
  const at = Date.parse(e.occurred_at);
  if (Number.isNaN(at)) throw new Error(`Некорректное время события: ${e.occurred_at}`);
  const ok = e.rating > 0;
  // Верный ответ раньше срока (то же слово второй раз в уроке) идёт в статистику, но интервал не
  // растит: три упражнения подряд — не три повторения. Ошибка учитывается всегда.
  const early = ok && state.next_review_at != null && at < Date.parse(state.next_review_at);
  const step = early ? null : algo.apply(state.data, e.rating);
  const wasLearned = state.level >= 2;
  const timed = e.response_ms != null && e.response_ms >= 0;
  const stats = {
    ...state,
    first_seen_at: state.first_seen_at ?? new Date(at).toISOString(),
    last_review_at: new Date(at).toISOString(),
    reviews: state.reviews + 1,
    correct: state.correct + (ok ? 1 : 0),
    errors: state.errors + (ok ? 0 : 1),
    lapses: state.lapses + (!ok && wasLearned ? 1 : 0),
    avg_response_ms: !timed ? state.avg_response_ms
      : Math.round(((state.avg_response_ms ?? 0) * state.timed_reviews + e.response_ms!) / (state.timed_reviews + 1)),
    timed_reviews: state.timed_reviews + (timed ? 1 : 0),
  };
  if (!step) return stats;
  return {
    ...stats,
    next_review_at: new Date(at + step.interval_minutes * 60_000).toISOString(),
    level: ok ? levelFor(step.interval_minutes) : 0,
    data: step.data,
  };
}

/** Состояние из всего лога ответов по одному слову — то, что сервер кладёт в `user_items.srs_state`. */
export function schedule(events: ReviewEvent[], algo: SrsAlgorithm = DEFAULT_ALGORITHM): SrsState {
  return orderEvents(events).reduce((s, e) => applyEvent(s, e, algo), emptyState(algo));
}

/** Пора ли повторять: новое (ни одного ответа) — нет, оно приходит из урока, а не из очереди. */
export function isDue(state: SrsState, now: Date = new Date()): boolean {
  return state.next_review_at != null && Date.parse(state.next_review_at) <= now.getTime();
}
