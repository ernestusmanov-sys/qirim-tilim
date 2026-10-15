import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";

/** Ревизия смены статуса — общая для правки, объединения в очереди и решений по расхождениям. */
export async function statusRevision(c: PoolClient, table: string, id: string, from: string, to: string, actor: Actor) {
  await c.query(
    `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
     SELECT $1, $2, coalesce(max(version), 0) + 1, 'human', $3, $4, $5 FROM ops.revisions WHERE entity_table = $1 AND entity_id = $2`,
    [table, id, actor.id, JSON.stringify({ review_status: from }), JSON.stringify({ review_status: to })]);
}

/**
 * Слово и всё в нём, что в одном из статусов `from`, — в статус `to`, с ревизией на каждую строку.
 * Правка проверенного или утверждённого (решение владельца 5) возвращает его проверяющему:
 * from = needs_review/verified/approved, to = imported.
 */
export async function moveLexemeStatus(c: PoolClient, lexemeId: string, from: string[], to: string, actor: Actor) {
  let moved = 0;
  for (const table of ["lang.lexemes", "lang.senses", "lang.translations", "lang.lexeme_variants"]) {
    const where = table === "lang.lexemes" ? "x.id = $1"
      : table === "lang.translations" ? "x.sense_id IN (SELECT id FROM lang.senses WHERE lexeme_id = $1)" : "x.lexeme_id = $1";
    const { rows } = await c.query<{ id: string; old: string }>(
      `UPDATE ${table} x SET review_status = $3 FROM ${table} o
       WHERE o.id = x.id AND ${where} AND x.review_status = ANY($2)
       RETURNING x.id, o.review_status AS old`, [lexemeId, from, to]);
    for (const r of rows) await statusRevision(c, table, r.id, r.old, to, actor);
    moved += rows.length;
  }
  if (moved) await c.query("UPDATE lang.lexemes SET updated_at = now() WHERE id = $1", [lexemeId]);
  return moved;
}
