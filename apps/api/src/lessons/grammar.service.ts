import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { GrammarInput } from "./lessons.schemas";

/**
 * Справочник грамматики (решение владельца 10): статья — заголовок, объяснение, примеры; блок
 * «правило» в уроке ссылается на статью. Пишет автор; проверка текста — на шаге 4.
 */
@Injectable()
export class GrammarService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async list() {
    return this.db.query(
      `SELECT g.id, g.title, g.explanation_md, g.examples, g."order", g.updated_at, u.display_name AS updated_by,
              (SELECT count(*)::int FROM content.lesson_blocks b WHERE b.block_type = 'rule' AND b.props->>'grammar_topic_id' = g.id::text) AS used_in
       FROM content.grammar_topics g LEFT JOIN learn.users u ON u.id = g.updated_by
       ORDER BY g."order" NULLS LAST, g.title`);
  }

  async create(input: GrammarInput, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [g] } = await c.query(
        `INSERT INTO content.grammar_topics(title, explanation_md, examples, "order", created_by, updated_by)
         SELECT $1, $2, $3, coalesce(max("order"), 0) + 1, $4, $4 FROM content.grammar_topics RETURNING *`,
        [input.title, input.explanation_md, JSON.stringify(input.examples), actor.id]);
      await this.revision(c, g.id, null, g, actor);
      return { id: g.id as string };
    });
  }

  async patch(id: string, input: GrammarInput, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [old] } = await c.query("SELECT title, explanation_md, examples FROM content.grammar_topics WHERE id = $1 FOR UPDATE", [id]);
      if (!old) throw new NotFoundException("Тема грамматики не найдена");
      const next = { title: input.title, explanation_md: input.explanation_md, examples: input.examples };
      if (JSON.stringify(next) === JSON.stringify({ title: old.title, explanation_md: old.explanation_md, examples: old.examples })) {
        return { changed: 0 };
      }
      await c.query(
        `UPDATE content.grammar_topics SET title = $2, explanation_md = $3, examples = $4, updated_by = $5, updated_at = now() WHERE id = $1`,
        [id, input.title, input.explanation_md, JSON.stringify(input.examples), actor.id]);
      await this.revision(c, id, old, next, actor);
      // Статья — часть урока: уроки со ссылкой на неё проверяют заново (как при правке блока).
      const { rows } = await c.query<{ id: string; old: string }>(
        `UPDATE content.lessons x SET status = 'draft', updated_at = now() FROM content.lessons o
         WHERE o.id = x.id AND x.status <> 'draft' AND x.id IN (
           SELECT lesson_id FROM content.lesson_blocks WHERE block_type = 'rule' AND props->>'grammar_topic_id' = $1)
         RETURNING x.id, o.status AS old`, [id]);
      for (const r of rows) {
        await c.query(
          `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
           SELECT 'content.lessons', $1, coalesce(max(version), 0) + 1, 'human', $2, $3, $4 FROM ops.revisions
           WHERE entity_table = 'content.lessons' AND entity_id = $1`,
          [r.id, actor.id, JSON.stringify({ status: r.old }), JSON.stringify({ status: "draft" })]);
      }
      return { changed: 1, lessons_back_to_draft: rows.length };
    });
  }

  private async revision(c: import("pg").PoolClient, id: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       SELECT 'content.grammar_topics', $1, coalesce(max(version), 0) + 1, 'human', $2, $3, $4 FROM ops.revisions
       WHERE entity_table = 'content.grammar_topics' AND entity_id = $1`,
      [id, actor.id, oldValue == null ? null : JSON.stringify(oldValue), JSON.stringify(newValue)]);
  }
}
