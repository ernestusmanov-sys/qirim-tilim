import { Inject, Injectable } from "@nestjs/common";
import { GradeOutcome, ratingFor, schedule, summarizeXp } from "@qirim/srs";
import { PoolClient } from "pg";
import { Learner } from "../auth/learner.guard";
import { DbService } from "../db/db.service";
import { SETTING_VALUES, SettingField, SyncEvent } from "./sync.schemas";

/** Насколько время события может опережать часы сервера (рассинхрон часов, `18-stage6-plan.md` раздел 7). */
const FUTURE_SKEW_MS = 10 * 60_000;

export type EventStatus = { client_event_id: string | null; status: "accepted" | "duplicate" | "rejected"; reason?: string };

const TABLE: Record<SyncEvent["kind"], string> = {
  answer: "learn.review_events", progress: "learn.progress_events", favorite: "learn.favorite_events",
  study: "learn.study_events", setting: "learn.setting_change_events",
};

/**
 * Синхронизация (`04-offline-sync.md`). push принимает события по одному (одно кривое не роняет
 * пачку), дубли по client_event_id гасит уникальный ключ, клиентское время ограничивается окном. Затем
 * пересчитывает затронутое производное состояние из всего лога: SRS — чистой функцией от
 * упорядоченных ответов, прогресс — «завершён» побеждает, избранное и «учить» — последнее действие,
 * настройки — последнее значение каждого поля. pull отдаёт производное состояние целиком.
 */
@Injectable()
export class SyncService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async push(learner: Learner, events: Array<{ raw: unknown; parsed: SyncEvent | null; error?: string }>, appVersion?: string) {
    return this.db.transaction(async (c) => {
      const { rows: [device] } = await c.query<{ registered_at: Date }>(
        `UPDATE learn.devices SET last_sync_at = now(), app_version = coalesce($3, app_version)
         WHERE user_id = $1 AND device_id = $2 RETURNING registered_at`, [learner.id, learner.device_id, appVersion ?? null]);
      const floor = device?.registered_at.getTime() ?? Date.now();
      const releases = new Map((await c.query<{ id: string; version: number }>("SELECT id, version FROM content.releases"))
        .rows.map((r) => [r.version, r.id]));
      const statuses: EventStatus[] = [];
      const rejected: Array<{ raw: unknown; reason: string }> = [];
      /** detail — для админки (текст ошибки базы); телефону уходит короткая причина. */
      const reject = (raw: unknown, id: string | null, reason: string, detail?: string) => {
        statuses.push({ client_event_id: id, status: "rejected", reason });
        rejected.push({ raw, reason: detail ? `${reason}: ${detail}` : reason });
      };
      const touched = { senses: new Set<string>(), lessons: new Set<string>(), lexemes: new Set<string>(), fields: new Set<SettingField>() };

      for (const { raw, parsed, error } of events) {
        const id = typeof (raw as { client_event_id?: unknown })?.client_event_id === "string"
          ? (raw as { client_event_id: string }).client_event_id : null;
        if (!parsed) { reject(raw, id, error ?? "invalid"); continue; }
        // Время — клиентское (порядок действий), но не из будущего и не раньше входа на этом устройстве.
        const at = Math.min(Math.max(Date.parse(parsed.occurred_at), floor), Date.now() + FUTURE_SKEW_MS);
        const occurredAt = new Date(at).toISOString();
        let releaseId: string | null = null;
        if ((parsed.kind === "answer" || parsed.kind === "progress") && parsed.release_version) {
          releaseId = releases.get(parsed.release_version) ?? null;
          if (!releaseId) { reject(raw, id, "unknown_release"); continue; }
        }
        await c.query("SAVEPOINT ev");
        try {
          const inserted = await this.insert(c, learner, parsed, occurredAt, releaseId);
          await c.query("RELEASE SAVEPOINT ev");
          if (!inserted) { statuses.push({ client_event_id: id, status: "duplicate" }); continue; }
        } catch (e) {
          await c.query("ROLLBACK TO SAVEPOINT ev");
          const err = e as { code?: string; message?: string };
          reject(raw, id, err.code ?? "error", err.message);
          continue;
        }
        statuses.push({ client_event_id: id, status: "accepted" });
        if ((parsed.kind === "answer" || parsed.kind === "study") && parsed.sense_id) touched.senses.add(parsed.sense_id);
        if (parsed.kind === "progress") touched.lessons.add(parsed.lesson_id);
        if (parsed.kind === "favorite") touched.lexemes.add(parsed.lexeme_id);
        if (parsed.kind === "setting") touched.fields.add(parsed.field);
      }

      await this.saveRejections(c, learner, rejected, appVersion);
      await this.deriveItems(c, learner.id, [...touched.senses]);
      await this.deriveProgress(c, learner.id, [...touched.lessons]);
      await this.deriveFavorites(c, learner.id, [...touched.lexemes]);
      await this.deriveSettings(c, learner.id, [...touched.fields]);
      return { statuses, server_time: new Date().toISOString() };
    });
  }

  /**
   * Отклонённое — в learn.sync_rejections (0037): телефон его удалит, а ошибка должна остаться видна в
   * админке. Событие — как прислано, длинное обрезается до признака.
   */
  private async saveRejections(c: PoolClient, l: Learner, rejected: Array<{ raw: unknown; reason: string }>, appVersion?: string) {
    for (const { raw, reason } of rejected) {
      const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 100) : null);
      const json = JSON.stringify(raw ?? null);
      await c.query(
        `INSERT INTO learn.sync_rejections(user_id, device_id, app_version, client_event_id, kind, reason, event)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [l.id, l.device_id, appVersion ?? null, str(r.client_event_id), str(r.kind), reason.slice(0, 500),
          json.length > 8000 ? JSON.stringify({ truncated: true, length: json.length }) : json]);
    }
  }

  /** Вставка события; false — такое уже было (повторная отправка). */
  private async insert(c: PoolClient, l: Learner, e: SyncEvent, at: string, releaseId: string | null): Promise<boolean> {
    const common = [l.id, l.device_id, e.client_event_id, at];
    let sql: string;
    let params: unknown[];
    switch (e.kind) {
      case "answer":
        sql = `INSERT INTO ${TABLE.answer}(user_id, device_id, client_event_id, occurred_at, source, sense_id, exercise_id,
                 exercise_type, lesson_id, release_id, outcome, rating, response_ms, answer)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`;
        params = [...common, e.source, e.sense_id ?? null, e.exercise_id ?? null, e.exercise_type ?? null, e.lesson_id ?? null,
          releaseId, e.outcome, ratingFor(e.outcome, e.response_ms), e.response_ms ?? null, e.answer ?? null];
        break;
      case "progress":
        sql = `INSERT INTO ${TABLE.progress}(user_id, device_id, client_event_id, occurred_at, lesson_id, release_id, status)
               VALUES ($1,$2,$3,$4,$5,$6,$7)`;
        params = [...common, e.lesson_id, releaseId, e.status];
        break;
      case "favorite":
        sql = `INSERT INTO ${TABLE.favorite}(user_id, device_id, client_event_id, occurred_at, lexeme_id, action) VALUES ($1,$2,$3,$4,$5,$6)`;
        params = [...common, e.lexeme_id, e.action];
        break;
      case "study":
        sql = `INSERT INTO ${TABLE.study}(user_id, device_id, client_event_id, occurred_at, sense_id, action) VALUES ($1,$2,$3,$4,$5,$6)`;
        params = [...common, e.sense_id, e.action];
        break;
      case "setting":
        sql = `INSERT INTO ${TABLE.setting}(user_id, device_id, client_event_id, occurred_at, field, value) VALUES ($1,$2,$3,$4,$5,$6)`;
        params = [...common, e.field, JSON.stringify(SETTING_VALUES[e.field].parse(e.value))];
        break;
    }
    const { rowCount } = await c.query(`${sql} ON CONFLICT (user_id, client_event_id) DO NOTHING`, params);
    return rowCount === 1;
  }

  // ------------------------------------------------------------------ производное состояние

  /**
   * SRS и «в изучении» по значению. SRS — из всех ответов с оценкой (свободный ответ вне SRS).
   * «В изучении» — итог последнего действия: «учить» → да, «убрать» → нет, ответ в уроке или
   * повторении → да (слова из урока попадают в изучение сами).
   */
  private async deriveItems(c: PoolClient, userId: string, senses: string[]) {
    if (!senses.length) return;
    const { rows } = await c.query<{ sense_id: string; client_event_id: string; occurred_at: Date; rating: number | null; response_ms: number | null; action: string | null }>(
      `SELECT sense_id, client_event_id, occurred_at, rating, response_ms, NULL AS action
         FROM learn.review_events WHERE user_id = $1 AND sense_id = ANY($2::uuid[])
       UNION ALL
       SELECT sense_id, client_event_id, occurred_at, NULL, NULL, action
         FROM learn.study_events WHERE user_id = $1 AND sense_id = ANY($2::uuid[])
       ORDER BY occurred_at, client_event_id`, [userId, senses]);
    for (const senseId of senses) {
      const mine = rows.filter((r) => r.sense_id === senseId);
      const state = schedule(mine.filter((r) => r.action === null && r.rating !== null).map((r) => ({
        occurred_at: r.occurred_at.toISOString(), rating: r.rating as 0 | 1 | 2 | 3, response_ms: r.response_ms,
        client_event_id: r.client_event_id })));
      const last = mine[mine.length - 1];
      const studying = !last ? false : last.action === null ? true : last.action === "add";
      await c.query(
        `INSERT INTO learn.user_items(user_id, item_type, sense_id, srs_state, next_review_at, studying, updated_at)
         VALUES ($1, 'sense', $2, $3, $4, $5, now())
         ON CONFLICT (user_id, sense_id) WHERE item_type = 'sense'
         DO UPDATE SET srs_state = EXCLUDED.srs_state, next_review_at = EXCLUDED.next_review_at,
                       studying = EXCLUDED.studying, updated_at = now()`,
        [userId, senseId, JSON.stringify(state), state.next_review_at, studying]);
    }
  }

  /** Прогресс урока: «завершён» побеждает «в процессе» независимо от времени; релиз — тот, где урок начат. */
  private async deriveProgress(c: PoolClient, userId: string, lessons: string[]) {
    if (!lessons.length) return;
    await c.query(
      `INSERT INTO learn.user_progress(user_id, lesson_id, status, completed_at, release_id, started_at)
       SELECT $1, lesson_id,
              CASE WHEN bool_or(status = 'completed') THEN 'completed' ELSE 'in_progress' END,
              min(occurred_at) FILTER (WHERE status = 'completed'),
              (array_agg(release_id ORDER BY occurred_at, client_event_id))[1],
              min(occurred_at)
       FROM learn.progress_events WHERE user_id = $1 AND lesson_id = ANY($2::uuid[]) GROUP BY lesson_id
       ON CONFLICT (user_id, lesson_id) DO UPDATE SET status = EXCLUDED.status, completed_at = EXCLUDED.completed_at,
             release_id = EXCLUDED.release_id, started_at = EXCLUDED.started_at`, [userId, lessons]);
  }

  /** Избранное — итог последнего по времени действия (не времени синхронизации). */
  private async deriveFavorites(c: PoolClient, userId: string, lexemes: string[]) {
    if (!lexemes.length) return;
    const { rows } = await c.query<{ lexeme_id: string; action: string; occurred_at: Date }>(
      `SELECT DISTINCT ON (lexeme_id) lexeme_id, action, occurred_at FROM learn.favorite_events
       WHERE user_id = $1 AND lexeme_id = ANY($2::uuid[]) ORDER BY lexeme_id, occurred_at DESC, client_event_id DESC`, [userId, lexemes]);
    for (const r of rows) {
      if (r.action === "add") {
        await c.query(`INSERT INTO learn.user_favorites(user_id, lexeme_id, added_at) VALUES ($1, $2, $3)
                       ON CONFLICT (user_id, lexeme_id) DO NOTHING`, [userId, r.lexeme_id, r.occurred_at]);
      } else {
        await c.query("DELETE FROM learn.user_favorites WHERE user_id = $1 AND lexeme_id = $2", [userId, r.lexeme_id]);
      }
    }
  }

  /** Настройки — последнее значение каждого поля отдельно (два устройства меняли разные поля — оба изменения живы). */
  private async deriveSettings(c: PoolClient, userId: string, fields: SettingField[]) {
    if (!fields.length) return;
    await c.query("INSERT INTO learn.user_settings(user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
    const { rows } = await c.query<{ field: SettingField; value: unknown }>(
      `SELECT DISTINCT ON (field) field, value FROM learn.setting_change_events
       WHERE user_id = $1 AND field = ANY($2::text[]) ORDER BY field, occurred_at DESC, client_event_id DESC`, [userId, fields]);
    for (const r of rows) {
      // Имя колонки — из закрытого списка схемы (SETTING_VALUES), не из запроса.
      if (!(r.field in SETTING_VALUES)) continue;
      await c.query(`UPDATE learn.user_settings SET ${r.field} = $2 WHERE user_id = $1`, [userId, r.value]);
    }
  }

  // ------------------------------------------------------------------ pull

  /** Всё производное состояние ученика — приложение заменяет им своё после синхронизации. */
  async pull(learner: Learner) {
    const id = learner.id;
    const [settings] = await this.db.query<{ daily_goal_xp: number; time_zone: string; [k: string]: unknown }>(
      `SELECT daily_goal_xp, goal, start_level, time_zone, onboarded, script_mode, interface_lang
       FROM learn.user_settings WHERE user_id = $1`, [id]);
    const s = settings ?? { daily_goal_xp: 20, goal: null, start_level: null, time_zone: "Europe/Simferopol", onboarded: false,
      script_mode: "cyrillic_only", interface_lang: "ru" };
    const items = await this.db.query(
      `SELECT sense_id, srs_state, next_review_at, studying FROM learn.user_items
       WHERE user_id = $1 AND item_type = 'sense' ORDER BY sense_id`, [id]);
    const progress = await this.db.query<{ lesson_id: string; status: string; release_version: number | null }>(
      `SELECT p.lesson_id, p.status, p.started_at, p.completed_at, r.version AS release_version
       FROM learn.user_progress p LEFT JOIN content.releases r ON r.id = p.release_id WHERE p.user_id = $1 ORDER BY p.lesson_id`, [id]);
    const favorites = (await this.db.query<{ lexeme_id: string }>(
      "SELECT lexeme_id FROM learn.user_favorites WHERE user_id = $1 ORDER BY added_at", [id])).map((f) => f.lexeme_id);
    const answers = await this.db.query<{ occurred_at: Date; outcome: GradeOutcome }>(
      "SELECT occurred_at, outcome FROM learn.review_events WHERE user_id = $1", [id]);
    const completions = await this.db.query<{ occurred_at: Date }>(
      "SELECT completed_at AS occurred_at FROM learn.user_progress WHERE user_id = $1 AND status = 'completed'", [id]);
    const xp = summarizeXp({
      answers: answers.map((a) => ({ occurred_at: a.occurred_at.toISOString(), outcome: a.outcome })),
      completions: completions.map((c) => ({ occurred_at: c.occurred_at.toISOString() })),
      dailyGoal: s.daily_goal_xp, timeZone: s.time_zone,
    });
    const achievements = await this.unlock(id, { xp, completed: progress.filter((p) => p.status === "completed"),
      studying: (items as Array<{ studying: boolean }>).filter((i) => i.studying).length });
    return { server_time: new Date().toISOString(), settings: s, items, progress, favorites, xp, achievements };
  }

  /** Достижения — объединение множеств: открытое не закрывается, повтор гасит первичный ключ. */
  private async unlock(userId: string, st: { xp: { longest_streak: number }; completed: Array<{ lesson_id: string }>; studying: number }) {
    const earned: string[] = [];
    if (st.completed.length >= 1) earned.push("first_lesson");
    if (st.xp.longest_streak >= 7) earned.push("streak_7");
    if (st.studying >= 100) earned.push("words_100");
    const [a0] = await this.db.query<{ lessons: string[] | null }>(
      `SELECT (SELECT array_agg(ls->>'id') FROM jsonb_array_elements(r.snapshot->'levels') lv,
                 jsonb_array_elements(lv->'sections') sc, jsonb_array_elements(sc->'topics') tp, jsonb_array_elements(tp->'lessons') ls
               WHERE lv->>'code' = 'A0') AS lessons
       FROM content.releases r ORDER BY r.version DESC LIMIT 1`);
    const done = new Set(st.completed.map((p) => p.lesson_id));
    if (a0?.lessons?.length && a0.lessons.every((l) => done.has(l))) earned.push("a0_done");
    if (earned.length) {
      await this.db.query(
        `INSERT INTO learn.user_achievements(user_id, achievement_id)
         SELECT $1, id FROM learn.achievements WHERE code = ANY($2::text[]) ON CONFLICT DO NOTHING`, [userId, earned]);
    }
    return this.db.query(
      `SELECT a.code, a.title, a.description, ua.earned_at FROM learn.user_achievements ua
       JOIN learn.achievements a ON a.id = ua.achievement_id WHERE ua.user_id = $1 ORDER BY ua.earned_at, a.code`, [userId]);
  }
}
