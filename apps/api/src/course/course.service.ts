import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { LessonPatchInput, TopicPatchInput } from "./course.schemas";

/** Уровни дерева: таблица, родитель, колонки, которые пишет ревизия. */
const NODES = {
  section: { table: "content.sections", parent: "level_id", label: "Раздел" },
  topic: { table: "content.topics", parent: "section_id", label: "Тема" },
  lesson: { table: "content.lessons", parent: "topic_id", label: "Урок" },
} as const;
type Node = keyof typeof NODES;

interface TreeRow { id: string; title: string; order: number; [key: string]: unknown }

/**
 * «Курс» (этап 4, шаг 1): дерево курс → уровень → раздел → тема → урок и его правка — создать,
 * переименовать, переместить, копировать, скрыть (раздел 16 ТЗ). Каждая правка — в ops.revisions
 * (раздел 32). Урок не удаляется — скрывается; раздел и тема удаляются, только если пусты.
 */
@Injectable()
export class CourseService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async tree() {
    const [course] = await this.db.query("SELECT id, title, description FROM content.courses ORDER BY created_at LIMIT 1");
    if (!course) throw new NotFoundException("Курса нет — миграция 0015 его создаёт");
    const levels = await this.db.query<TreeRow>(
      `SELECT id, code, title, "order" FROM content.levels WHERE course_id = $1 ORDER BY "order"`, [course.id]);
    const sections = await this.db.query<TreeRow & { level_id: string }>(
      `SELECT s.id, s.level_id, s.title, s."order" FROM content.sections s JOIN content.levels l ON l.id = s.level_id
       WHERE l.course_id = $1 ORDER BY s."order"`, [course.id]);
    const topics = await this.db.query<TreeRow & { section_id: string }>(
      `SELECT t.id, t.section_id, t.title, t.goal, t."order" FROM content.topics t
       JOIN content.sections s ON s.id = t.section_id JOIN content.levels l ON l.id = s.level_id
       WHERE l.course_id = $1 ORDER BY t."order"`, [course.id]);
    const lessons = await this.db.query<TreeRow & { topic_id: string }>(
      `SELECT ls.id, ls.topic_id, ls.title, ls.goal, ls."order", ls.status, ls.is_hidden, ls.copied_from, ls.updated_at,
              (SELECT count(*)::int FROM content.lesson_blocks b WHERE b.lesson_id = ls.id) AS blocks,
              cu.display_name AS created_by, uu.display_name AS updated_by
       FROM content.lessons ls
       JOIN content.topics t ON t.id = ls.topic_id JOIN content.sections s ON s.id = t.section_id
       JOIN content.levels l ON l.id = s.level_id
       LEFT JOIN learn.users cu ON cu.id = ls.created_by LEFT JOIN learn.users uu ON uu.id = ls.updated_by
       WHERE l.course_id = $1 ORDER BY ls."order"`, [course.id]);
    const by = <T extends Record<string, unknown>>(rows: T[], key: keyof T, id: string) => rows.filter((r) => r[key] === id);
    return {
      ...course,
      levels: levels.map((l) => ({
        ...l,
        sections: by(sections, "level_id", l.id).map(({ level_id: _l, ...s }) => ({
          ...s,
          topics: by(topics, "section_id", s.id).map(({ section_id: _s, ...t }) => ({
            ...t,
            lessons: by(lessons, "topic_id", t.id).map(({ topic_id: _t, ...ls }) => ls),
          })),
        })),
      })),
    };
  }

  // ------------------------------------------------------------------ создание

  async createSection(levelId: string, title: string, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      await this.mustExist(c, "content.levels", levelId, "Уровень");
      return this.insert(c, "section", levelId, { title, created_by: actor.id }, actor);
    });
  }

  async createTopic(sectionId: string, title: string, goal: string | null, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      await this.mustExist(c, "content.sections", sectionId, "Раздел");
      return this.insert(c, "topic", sectionId, { title, goal, created_by: actor.id }, actor);
    });
  }

  async createLesson(topicId: string, title: string, goal: string | null, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      await this.mustExist(c, "content.topics", topicId, "Тема");
      return this.insert(c, "lesson", topicId, { title, goal, created_by: actor.id, updated_by: actor.id }, actor);
    });
  }

  // ------------------------------------------------------------------ правка

  async renameSection(id: string, title: string, actor: Actor) {
    return this.db.tx(actor.id, (c) => this.patch(c, "section", id, { title }, actor));
  }

  async patchTopic(id: string, input: TopicPatchInput, actor: Actor) {
    return this.db.tx(actor.id, (c) => this.patch(c, "topic", id, input, actor));
  }

  /**
   * Правка урока. Название и цель — содержание: правка проверенного или отправленного на проверку
   * урока возвращает его в черновик (план, шаг 4). «Скрыть» содержание не меняет — статус прежний.
   */
  async patchLesson(id: string, input: LessonPatchInput, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const res = await this.patch(c, "lesson", id, { ...input, updated_by: actor.id }, actor);
      const content = input.title !== undefined || input.goal !== undefined;
      if (res.changed && content) {
        const { rows } = await c.query<{ old: string }>(
          `UPDATE content.lessons x SET status = 'draft' FROM content.lessons o
           WHERE o.id = x.id AND x.id = $1 AND x.status <> 'draft' RETURNING o.status AS old`, [id]);
        if (rows[0]) await this.revision(c, "content.lessons", id, { status: rows[0].old }, { status: "draft" }, actor);
      }
      return res;
    });
  }

  async deleteSection(id: string, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const row = await this.lock(c, "section", id);
      const { rows: [n] } = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM content.topics WHERE section_id = $1", [id]);
      if (n.n) throw new ConflictException("В разделе есть темы — сначала перенесите или удалите их");
      await c.query("DELETE FROM content.sections WHERE id = $1", [id]);
      await this.revision(c, "content.sections", id, row, null, actor);
      await this.renumber(c, "section", row.level_id as string);
      return { deleted: true };
    });
  }

  async deleteTopic(id: string, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const row = await this.lock(c, "topic", id);
      const { rows: [n] } = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM content.lessons WHERE topic_id = $1", [id]);
      if (n.n) throw new ConflictException("В теме есть уроки — уроки не удаляются, их можно перенести или скрыть");
      await c.query("DELETE FROM content.topics WHERE id = $1", [id]);
      await this.revision(c, "content.topics", id, row, null, actor);
      await this.renumber(c, "topic", row.section_id as string);
      return { deleted: true };
    });
  }

  // ------------------------------------------------------------------ перемещение

  async moveSection(id: string, position: number, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const row = await this.lock(c, "section", id);
      return this.place(c, "section", id, row, row.level_id as string, position, actor);
    });
  }

  async moveTopic(id: string, sectionId: string, position: number, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const row = await this.lock(c, "topic", id);
      await this.sameCourse(c, "section", row.section_id as string, sectionId);
      return this.place(c, "topic", id, row, sectionId, position, actor);
    });
  }

  async moveLesson(id: string, topicId: string, position: number, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const row = await this.lock(c, "lesson", id);
      await this.sameCourse(c, "topic", row.topic_id as string, topicId);
      return this.place(c, "lesson", id, row, topicId, position, actor);
    });
  }

  /** Копия урока — сразу после исходного, черновиком, с теми же блоками; исходный не меняется. */
  async copyLesson(id: string, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const src = await this.lock(c, "lesson", id);
      await c.query(`SELECT id FROM content.lessons WHERE topic_id = $1 FOR UPDATE`, [src.topic_id]);
      await c.query(`UPDATE content.lessons SET "order" = "order" + 1 WHERE topic_id = $1 AND "order" > $2`, [src.topic_id, src.order]);
      const { rows: [copy] } = await c.query(
        `INSERT INTO content.lessons(topic_id, title, goal, "order", status, copied_from, created_by, updated_by)
         VALUES ($1, $2, $3, $4, 'draft', $5, $6, $6) RETURNING *`,
        [src.topic_id, `${src.title} (копия)`.slice(0, 200), src.goal, Number(src.order) + 1, id, actor.id]);
      // Блоки — по одному, чтобы знать, какой блок копии соответствует какому блоку исходника.
      const { rows: srcBlocks } = await c.query<{ id: string }>(
        `SELECT id FROM content.lesson_blocks WHERE lesson_id = $1 ORDER BY "order", id`, [id]);
      const blockMap: Record<string, string> = {};
      const blocks = [];
      for (const s of srcBlocks) {
        const { rows: [b] } = await c.query(
          `INSERT INTO content.lesson_blocks(lesson_id, block_type, "order", schema_version, props, created_by, updated_by)
           SELECT $2, block_type, "order", schema_version, props, $3, $3 FROM content.lesson_blocks WHERE id = $1 RETURNING *`,
          [s.id, copy.id, actor.id]);
        blockMap[s.id] = b.id;
        blocks.push(b);
      }
      // Упражнения копируются вместе с уроком (этап 5): у копии — свои, блоки копии ссылаются на них, а
      // «вопрос к тексту» — на блок «чтение» копии, не исходника (ревью безопасности 87007e8: иначе правка
      // текста в исходнике меняла бы уже проверенную копию и её релиз, не возвращая копию в черновик).
      const { rows: srcExercises } = await c.query<{ id: string; config: Record<string, unknown> }>(
        "SELECT id, config FROM content.exercises WHERE lesson_id = $1 ORDER BY created_at, id", [id]);
      const exercises = [];
      for (const s of srcExercises) {
        const config = s.config.reading_block_id
          ? { ...s.config, reading_block_id: blockMap[String(s.config.reading_block_id)] ?? null } : s.config;
        const { rows: [e] } = await c.query(
          `INSERT INTO content.exercises(lesson_id, exercise_type, title, config, schema_version, lexeme_ids, word_form_ids,
             review_status, generated_by, created_by, updated_by)
           SELECT $2, exercise_type, title, $4, schema_version, lexeme_ids, word_form_ids, review_status, generated_by, $3, $3
           FROM content.exercises WHERE id = $1 RETURNING *`, [s.id, copy.id, actor.id, JSON.stringify(config)]);
        exercises.push(e);
        const { rows: [src] } = await c.query<{ id: string }>("SELECT id FROM content.lesson_blocks WHERE exercise_id = $1 AND lesson_id = $2", [s.id, id]);
        if (src && blockMap[src.id]) {
          await c.query("UPDATE content.lesson_blocks SET exercise_id = $2 WHERE id = $1", [blockMap[src.id], e.id]);
          const b = blocks.find((x) => x.id === blockMap[src.id]);
          if (b) b.exercise_id = e.id;
        }
      }
      for (const e of exercises) await this.revision(c, "content.exercises", e.id, null, e, actor);
      const rowCount = blocks.length;
      await this.revision(c, "content.lessons", copy.id, null, { ...copy, copied_blocks: rowCount }, actor);
      // История каждого блока копии: кто её сделал. Составители исходного урока остаются составителями
      // копии через copied_from (content.lesson_editors, 0018) — четыре глаза на проверке.
      for (const b of blocks) await this.revision(c, "content.lesson_blocks", b.id, null, b, actor);
      await this.renumber(c, "lesson", src.topic_id as string);
      return { id: copy.id, blocks: rowCount };
    });
  }

  // ------------------------------------------------------------------ внутреннее

  private async insert(c: PoolClient, node: Node, parentId: string, values: Record<string, unknown>, actor: Actor) {
    const n = NODES[node];
    // "order" — в конец: max + 1 (порядок соседей держит renumber).
    const cols = Object.keys(values);
    const { rows: [row] } = await c.query(
      `INSERT INTO ${n.table}(${n.parent}, ${cols.join(", ")}, "order")
       SELECT $1, ${cols.map((_, i) => `$${i + 2}`).join(", ")}, coalesce(max("order"), 0) + 1
       FROM ${n.table} WHERE ${n.parent} = $1 RETURNING *`,
      [parentId, ...cols.map((k) => values[k])]);
    await this.revision(c, n.table, row.id, null, row, actor);
    return { id: row.id as string };
  }

  private async patch(c: PoolClient, node: Node, id: string, values: Record<string, unknown>, actor: Actor) {
    const n = NODES[node];
    const old = await this.lock(c, node, id);
    const changed = Object.entries(values).filter(([k, v]) => v !== undefined && k !== "updated_by"
      && JSON.stringify(old[k] ?? null) !== JSON.stringify(v ?? null));
    if (!changed.length) return { changed: 0 };
    const set = [...changed, ...(values.updated_by ? [["updated_by", values.updated_by] as [string, unknown]] : [])];
    await c.query(
      `UPDATE ${n.table} SET ${set.map(([k], i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`,
      [id, ...set.map(([, v]) => v)]);
    await this.revision(c, n.table, id,
      Object.fromEntries(changed.map(([k]) => [k, old[k] ?? null])), Object.fromEntries(changed), actor);
    return { changed: changed.length };
  }

  /** Поставить узел на место `position` среди детей `parentId` (в том числе другого родителя). */
  private async place(c: PoolClient, node: Node, id: string, row: Record<string, unknown>, parentId: string,
                      position: number, actor: Actor) {
    const n = NODES[node];
    const oldParent = row[n.parent] as string;
    await c.query(`SELECT id FROM ${n.table} WHERE ${n.parent} = ANY($1::uuid[]) FOR UPDATE`, [[oldParent, parentId]]);
    const { rows: siblings } = await c.query<{ id: string }>(
      `SELECT id FROM ${n.table} WHERE ${n.parent} = $1 AND id <> $2 ORDER BY "order", id`, [parentId, id]);
    const ids = siblings.map((s) => s.id);
    ids.splice(Math.min(position, ids.length), 0, id);
    if (oldParent !== parentId) await c.query(`UPDATE ${n.table} SET ${n.parent} = $2, updated_at = now() WHERE id = $1`, [id, parentId]);
    await this.writeOrder(c, n.table, ids);
    if (oldParent !== parentId) await this.renumber(c, node, oldParent);
    const newOrder = ids.indexOf(id) + 1;
    if (oldParent !== parentId || Number(row.order) !== newOrder) {
      await this.revision(c, n.table, id, { [n.parent]: oldParent, order: row.order }, { [n.parent]: parentId, order: newOrder }, actor);
    }
    return { order: newOrder };
  }

  private async renumber(c: PoolClient, node: Node, parentId: string) {
    const n = NODES[node];
    const { rows } = await c.query<{ id: string }>(`SELECT id FROM ${n.table} WHERE ${n.parent} = $1 ORDER BY "order", id`, [parentId]);
    await this.writeOrder(c, n.table, rows.map((r) => r.id));
  }

  private async writeOrder(c: PoolClient, table: string, ids: string[]) {
    if (!ids.length) return;
    await c.query(
      `UPDATE ${table} x SET "order" = v.ord FROM unnest($1::uuid[]) WITH ORDINALITY AS v(id, ord)
       WHERE x.id = v.id AND x."order" IS DISTINCT FROM v.ord`, [ids]);
  }

  private async lock(c: PoolClient, node: Node, id: string) {
    const n = NODES[node];
    const { rows: [row] } = await c.query(`SELECT * FROM ${n.table} WHERE id = $1 FOR UPDATE`, [id]);
    if (!row) throw new NotFoundException(`${n.label} не найден${node === "topic" ? "а" : ""}`);
    return row as Record<string, unknown>;
  }

  private async mustExist(c: PoolClient, table: string, id: string, label: string) {
    const { rowCount } = await c.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR SHARE`, [id]);
    if (!rowCount) throw new BadRequestException(`${label} не найден`);
  }

  /** Перенос — только внутри того же курса (родитель нового места существует и в том же курсе). */
  private async sameCourse(c: PoolClient, node: "section" | "topic", fromId: string, toId: string) {
    const courseOf = node === "section"
      ? "SELECT l.course_id FROM content.sections s JOIN content.levels l ON l.id = s.level_id WHERE s.id = $1"
      : `SELECT l.course_id FROM content.topics t JOIN content.sections s ON s.id = t.section_id
         JOIN content.levels l ON l.id = s.level_id WHERE t.id = $1`;
    const { rows: [to] } = await c.query(courseOf, [toId]);
    if (!to) throw new BadRequestException(node === "section" ? "Раздел не найден" : "Тема не найдена");
    const { rows: [from] } = await c.query(courseOf, [fromId]);
    if (from.course_id !== to.course_id) throw new BadRequestException("Переносить можно только внутри курса");
  }

  private async revision(c: PoolClient, table: string, id: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       SELECT $1, $2, coalesce(max(version), 0) + 1, 'human', $3, $4, $5 FROM ops.revisions WHERE entity_table = $1 AND entity_id = $2`,
      [table, id, actor.id, oldValue == null ? null : JSON.stringify(oldValue), newValue == null ? null : JSON.stringify(newValue)]);
  }
}
