import { Inject, Injectable } from "@nestjs/common";
import { DbService } from "../db/db.service";
import { JournalQueryInput } from "./journal.schemas";

/**
 * «Журнал решений» (этап 3, шаг 4): все решения людей одной лентой — очередь, проверка, правка,
 * расхождения, сведения об источниках. Только чтение; отмены нет (решение владельца 5). Собирается из
 * первичных таблиц, а не из ops.admin_audit: комментарии и предметы решений лежат там.
 */
const FEED = `
  SELECT d.decided_at AS at, d.decided_by AS actor_id, 'queue' AS kind,
         CASE d.action WHEN 'create' THEN 'created' WHEN 'merge' THEN 'merged' WHEN 'postpone' THEN 'postponed' ELSE 'rejected' END AS action,
         d.lexeme_ids[1] AS lexeme_id, g.display AS target, d.note,
         jsonb_build_object('in_batch', d.in_batch, 'group_id', d.group_id, 'lexemes', coalesce(cardinality(d.lexeme_ids), 0)) AS extra
  FROM src.review_decisions d JOIN src.review_groups g ON g.id = d.group_id
  UNION ALL
  SELECT ra.created_at, ra.actor_id, 'review',
         CASE ra.action WHEN 'verify' THEN 'verified' WHEN 'return' THEN 'returned' WHEN 'approve' THEN 'approved' ELSE 'edited' END,
         ra.lexeme_id, NULL, ra.note,
         jsonb_build_object('in_batch', ra.in_batch, 'senses', coalesce(cardinality(ra.sense_ids), 0))
  FROM lang.review_actions ra
  UNION ALL
  SELECT r.changed_at, r.actor_id, 'conflict', 'conflict', c.lexeme_id, c.description, r.new_value->>'note',
         jsonb_build_object('resolution', r.new_value->>'resolution', 'rule', c.rule, 'conflict_id', c.id)
  FROM ops.revisions r JOIN lang.conflicts c ON c.id = r.entity_id
  WHERE r.entity_table = 'lang.conflicts' AND r.actor_type = 'human' AND r.new_value ? 'resolution'
    AND r.new_value->>'resolution' <> 'gone'
  UNION ALL
  SELECT r.changed_at, r.actor_id, 'source', 'source', NULL, s.title, NULL, jsonb_build_object('fields', r.new_value, 'source_id', s.id)
  FROM ops.revisions r JOIN src.sources s ON s.id = r.entity_id
  WHERE r.entity_table = 'src.sources'
  UNION ALL
  SELECT lr.created_at, lr.actor_id, 'lesson',
         CASE lr.action WHEN 'submit' THEN 'lesson_submitted' WHEN 'approve' THEN 'lesson_reviewed' ELSE 'lesson_returned' END,
         NULL, ls.title, lr.note, jsonb_build_object('lesson_id', ls.id)
  FROM content.lesson_reviews lr JOIN content.lessons ls ON ls.id = lr.lesson_id
  UNION ALL
  SELECT rl.published_at, rl.published_by, 'release', 'release_published', NULL, 'Релиз ' || rl.version, rl.note,
         jsonb_build_object('version', rl.version) || rl.summary
  FROM content.releases rl`;

const PERIODS: Record<string, string> = { today: "1 day", week: "7 days", month: "1 month" };

@Injectable()
export class JournalService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async list(q: JournalQueryInput) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replaceAll("?", `$${params.length}`));
    };
    if (q.actor) add("f.actor_id = ?", q.actor);
    if (q.action) add("f.action = ?", q.action);
    if (q.lexeme) add("f.lexeme_id = ?", q.lexeme);
    if (q.period !== "all") where.push(`f.at >= now() - interval '${PERIODS[q.period]}'`);
    params.push(q.limit, q.offset);
    const rows = await this.db.query(
      `SELECT f.at, f.kind, f.action, f.lexeme_id, coalesce(l.lemma_cyrillic, f.target) AS target, l.lemma_cyrillic AS lemma,
              f.target AS subject, f.note, f.extra, u.display_name AS actor, u.role AS actor_role, count(*) OVER () AS total
       FROM (${FEED}) f
       LEFT JOIN learn.users u ON u.id = f.actor_id
       LEFT JOIN lang.lexemes l ON l.id = f.lexeme_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY f.at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const total = rows.length ? Number(rows[0].total) : 0;
    return { total, items: rows.map(({ total: _t, ...r }) => r) };
  }

  /** Сотрудники, у которых есть решения, — для фильтра «Кто». */
  async actors() {
    return this.db.query(
      `SELECT u.id, u.display_name AS name, u.role FROM learn.users u
       WHERE u.id IN (SELECT actor_id FROM (${FEED}) f WHERE actor_id IS NOT NULL) ORDER BY u.display_name`);
  }
}
