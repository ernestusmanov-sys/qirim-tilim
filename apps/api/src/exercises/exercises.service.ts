import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { LessonsService } from "../lessons/lessons.service";
import { ExerciseRow, ExerciseViews } from "./exercise-views.service";
import { grade, Response } from "@qirim/answer-check";
import { EMPTY_CONFIG, ExerciseType, parseConfig, SCHEMA_VERSION, wordRefs } from "./types";

/**
 * Упражнения урока (этап 5, шаг 1; раздел 18 ТЗ): создать (вместе с блоком «упражнение» в уроке),
 * заполнить, удалить, посмотреть глазами ученика и проверить ответ. Каждая правка — в ops.revisions;
 * правка упражнения проверенного урока возвращает урок в черновик (как правка блока).
 */
@Injectable()
export class ExercisesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(LessonsService) private readonly lessons: LessonsService,
    @Inject(ExerciseViews) private readonly viewer: ExerciseViews,
  ) {}

  async list(lessonId: string) {
    const rows = await this.db.query<ExerciseRow>(
      `SELECT e.id, e.lesson_id, e.exercise_type, e.title, e.config, e.schema_version, e.updated_at,
              (SELECT b.id FROM content.lesson_blocks b WHERE b.exercise_id = e.id LIMIT 1) AS block_id
       FROM content.exercises e WHERE e.lesson_id = $1 ORDER BY e.created_at, e.id`, [lessonId]);
    return this.viewer.views(rows);
  }

  async get(id: string) {
    const [row] = await this.db.query<ExerciseRow>(
      `SELECT id, lesson_id, exercise_type, title, config, schema_version, updated_at FROM content.exercises WHERE id = $1`, [id]);
    if (!row) throw new NotFoundException("Упражнение не найдено");
    return (await this.viewer.views([row]))[0];
  }

  /** Новое упражнение: пустая заготовка (или переданный config) и блок «упражнение» в уроке. */
  async create(lessonId: string, type: ExerciseType, config: unknown | undefined, title: string, position: number | undefined, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rowCount } = await c.query("SELECT 1 FROM content.lessons WHERE id = $1 FOR UPDATE", [lessonId]);
      if (!rowCount) throw new NotFoundException("Урок не найден");
      const value = config === undefined ? EMPTY_CONFIG[type] : await this.checkConfig(c, lessonId, type, config);
      const { rows: [e] } = await c.query(
        `INSERT INTO content.exercises(lesson_id, exercise_type, title, config, schema_version, lexeme_ids, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id, lesson_id, exercise_type, title, config`,
        [lessonId, type, title, JSON.stringify(value), SCHEMA_VERSION, this.lexemes(type, value), actor.id]);
      await this.lessons.revision(c, "content.exercises", e.id, null, e, actor);
      const { rows: siblings } = await c.query<{ id: string }>(
        `SELECT id FROM content.lesson_blocks WHERE lesson_id = $1 ORDER BY "order", id FOR UPDATE`, [lessonId]);
      const { rows: [b] } = await c.query(
        `INSERT INTO content.lesson_blocks(lesson_id, block_type, "order", schema_version, props, exercise_id, created_by, updated_by)
         VALUES ($1, 'exercise', $2, 1, '{"note": ""}', $3, $4, $4) RETURNING *`,
        [lessonId, siblings.length + 1, e.id, actor.id]);
      if (position !== undefined && position < siblings.length) {
        const ids = siblings.map((s) => s.id);
        ids.splice(position, 0, b.id);
        await c.query(
          `UPDATE content.lesson_blocks x SET "order" = v.ord FROM unnest($1::uuid[]) WITH ORDINALITY AS v(id, ord)
           WHERE x.id = v.id AND x."order" IS DISTINCT FROM v.ord`, [ids]);
      }
      await this.lessons.revision(c, "content.lesson_blocks", b.id, null, b, actor);
      await this.lessons.touch(c, lessonId, actor);
      return { id: e.id as string, block_id: b.id as string };
    });
  }

  async patch(id: string, input: { title?: string; config?: unknown }, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const old = await this.lock(c, id);
      const next: Record<string, unknown> = {};
      if (input.title !== undefined && input.title !== old.title) next.title = input.title;
      if (input.config !== undefined) {
        const value = await this.checkConfig(c, old.lesson_id, old.exercise_type, input.config);
        if (JSON.stringify(value) !== JSON.stringify(old.config)) next.config = value;
      }
      if (!Object.keys(next).length) return { changed: 0 };
      await c.query(
        `UPDATE content.exercises SET title = coalesce($2, title), config = coalesce($3, config), schema_version = $4,
                lexeme_ids = coalesce($5, lexeme_ids), updated_by = $6, updated_at = now() WHERE id = $1`,
        [id, next.title ?? null, next.config ? JSON.stringify(next.config) : null, SCHEMA_VERSION,
          next.config ? this.lexemes(old.exercise_type, next.config) : null, actor.id]);
      await this.lessons.revision(c, "content.exercises", id,
        Object.fromEntries(Object.keys(next).map((k) => [k, (old as unknown as Record<string, unknown>)[k]])), next, actor);
      await this.lessons.touch(c, old.lesson_id, actor);
      return { changed: Object.keys(next).length };
    });
  }

  /** Удалить упражнение вместе с его блоком в уроке. */
  async remove(id: string, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const old = await this.lock(c, id);
      const { rows: blocks } = await c.query("DELETE FROM content.lesson_blocks WHERE exercise_id = $1 RETURNING *", [id]);
      for (const b of blocks) await this.lessons.revision(c, "content.lesson_blocks", b.id, b, null, actor);
      const { rows } = await c.query<{ id: string }>(
        `SELECT id FROM content.lesson_blocks WHERE lesson_id = $1 ORDER BY "order", id`, [old.lesson_id]);
      if (rows.length) {
        await c.query(
          `UPDATE content.lesson_blocks x SET "order" = v.ord FROM unnest($1::uuid[]) WITH ORDINALITY AS v(id, ord)
           WHERE x.id = v.id AND x."order" IS DISTINCT FROM v.ord`, [rows.map((r) => r.id)]);
      }
      await c.query("DELETE FROM content.exercises WHERE id = $1", [id]);
      await this.lessons.revision(c, "content.exercises", id, old, null, actor);
      await this.lessons.touch(c, old.lesson_id, actor);
      return { deleted: true };
    });
  }

  /**
   * Заготовки из карточек слов урока (шаг 5): на каждое слово — «выбрать перевод» (неверные варианты —
   * другие слова урока) и «ввести перевод»; на урок — «сопоставить» (до 8 пар). Уже сделанные по этому
   * слову и типу — не повторяются. Заготовка — обычное упражнение: автор правит, проверяющий проверяет.
   */
  async fromWords(lessonId: string, actor: Actor) {
    const cards = await this.db.query<{ lexeme_id: string; sense_id: string | null }>(
      `SELECT DISTINCT ON (props->>'lexeme_id') props->>'lexeme_id' AS lexeme_id, props->>'sense_id' AS sense_id
       FROM content.lesson_blocks WHERE lesson_id = $1 AND block_type = 'word_card' AND props->>'lexeme_id' IS NOT NULL
       ORDER BY props->>'lexeme_id', "order"`, [lessonId]);
    if (!cards.length) throw new BadRequestException("В уроке нет карточек слов — заготовки делаются из них");
    const have = await this.db.query<{ exercise_type: string; lexeme_id: string | null }>(
      `SELECT exercise_type, config->'word'->>'lexeme_id' AS lexeme_id FROM content.exercises WHERE lesson_id = $1`, [lessonId]);
    const done = new Set(have.map((h) => `${h.exercise_type}:${h.lexeme_id}`));
    const word = (c: { lexeme_id: string; sense_id: string | null }) => (c.sense_id ? { lexeme_id: c.lexeme_id, sense_id: c.sense_id } : { lexeme_id: c.lexeme_id });
    const created: string[] = [];
    for (const c of cards) {
      const others = cards.filter((x) => x.lexeme_id !== c.lexeme_id).slice(0, 3).map(word);
      if (others.length >= 2 && !done.has(`choose_translation:${c.lexeme_id}`)) {
        created.push((await this.create(lessonId, "choose_translation", { direction: "kt_to_ru", word: word(c), distractors: others }, "", undefined, actor)).id);
      }
      if (!done.has(`type_answer:${c.lexeme_id}`)) {
        created.push((await this.create(lessonId, "type_answer", { direction: "ru_to_kt", word: word(c), answers: [] }, "", undefined, actor)).id);
      }
    }
    if (cards.length >= 3 && !have.some((h) => h.exercise_type === "match")) {
      created.push((await this.create(lessonId, "match", { pairs: cards.slice(0, 8).map(word) }, "", undefined, actor)).id);
    }
    return { created: created.length, ids: created };
  }

  /** Проверить ответ — как его проверит приложение (предпросмотр «глазами ученика»). */
  async check(id: string, response: Response) {
    const v = await this.get(id);
    if (v.problems.length) throw new BadRequestException(`Упражнение не готово: ${v.problems[0]}`);
    return grade(v.presented, response);
  }

  // ------------------------------------------------------------------ внутреннее

  private lexemes(type: ExerciseType, config: unknown) {
    const ids = [...new Set(wordRefs(type, (config ?? {}) as Record<string, unknown>).map((w) => w.lexeme_id))];
    return ids.length ? ids : null;
  }

  /** Схема типа + ссылки: слова — из словаря (крымскотатарские), картинка — из «Медиа», блок «чтение» — этого урока. */
  private async checkConfig(c: PoolClient, lessonId: string, type: ExerciseType, config: unknown) {
    const r = parseConfig(type, config);
    if (!r.ok) throw new BadRequestException({ message: r.errors[0], issues: r.errors });
    const v = r.config;
    for (const w of wordRefs(type, v)) {
      const { rowCount } = await c.query("SELECT 1 FROM lang.lexemes WHERE id = $1 AND language = 'kt'", [w.lexeme_id]);
      if (!rowCount) throw new BadRequestException("Слово не найдено в словаре");
      if (w.sense_id) {
        const { rowCount: ok } = await c.query("SELECT 1 FROM lang.senses WHERE id = $1 AND lexeme_id = $2", [w.sense_id, w.lexeme_id]);
        if (!ok) throw new BadRequestException("Значение не из этого слова");
      }
    }
    if (v.media_id) {
      const { rows: [m] } = await c.query<{ kind: string }>("SELECT kind FROM content.media WHERE id = $1", [v.media_id]);
      if (!m) throw new BadRequestException("Файл не найден в «Медиа»");
      if (m.kind !== "image") throw new BadRequestException("Нужна картинка");
    }
    if (v.reading_block_id) {
      const { rowCount } = await c.query("SELECT 1 FROM content.lesson_blocks WHERE id = $1 AND lesson_id = $2 AND block_type = 'reading'",
        [v.reading_block_id, lessonId]);
      if (!rowCount) throw new BadRequestException("Блок «чтение» не из этого урока");
    }
    if (v.grammar_topic_id) {
      const { rowCount } = await c.query("SELECT 1 FROM content.grammar_topics WHERE id = $1", [v.grammar_topic_id]);
      if (!rowCount) throw new BadRequestException("Тема грамматики не найдена");
    }
    return v;
  }

  private async lock(c: PoolClient, id: string) {
    const { rows: [e] } = await c.query<ExerciseRow>(
      "SELECT id, lesson_id, exercise_type, title, config FROM content.exercises WHERE id = $1 FOR UPDATE", [id]);
    if (!e) throw new NotFoundException("Упражнение не найдено");
    await c.query("SELECT 1 FROM content.lessons WHERE id = $1 FOR UPDATE", [e.lesson_id]);
    return e;
  }
}
