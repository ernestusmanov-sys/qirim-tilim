import { Inject, Injectable } from "@nestjs/common";
import { DbService } from "../db/db.service";
import { DictWord, present } from "@qirim/answer-check";
import { ExerciseType, parseConfig, wordRefs } from "./types";

export interface ExerciseRow {
  id: string; lesson_id: string; exercise_type: ExerciseType; title: string; config: Record<string, unknown>;
  schema_version: number; updated_at: string;
}

/** Сборка упражнений для экрана, урока и релиза: config, замечания, вид «глазами ученика».
 * Отдельно от ExercisesService — им пользуются и урок (замечания), и релиз (этап 5, шаг 4). */
@Injectable()
export class ExerciseViews {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Упражнение для экрана: config, замечания и вид «глазами ученика». */
  async views(rows: ExerciseRow[], opts: { approvedOnly?: boolean } = {}) {
    const ids = [...new Set(rows.flatMap((r) => wordRefs(r.exercise_type, r.config).map((w) => w.lexeme_id)))];
    const words = await this.words(ids, opts.approvedOnly);
    const readingIds = rows.map((r) => r.config.reading_block_id).filter(Boolean).map(String);
    // Текст «вопроса к тексту» — только из блока «чтение» того же урока: чужой блок не показывается
    // (ревью безопасности 87007e8 — его правят без возврата этого урока в черновик).
    const readings = new Map<string, { kt: string; title: string; lesson_id: string }>();
    if (readingIds.length) {
      for (const b of await this.db.query<{ id: string; lesson_id: string; props: { kt: string; title: string } }>(
        `SELECT id, lesson_id, props FROM content.lesson_blocks WHERE id = ANY($1::uuid[]) AND block_type = 'reading'`, [readingIds])) {
        readings.set(b.id, { ...b.props, lesson_id: b.lesson_id });
      }
    }
    return rows.map((r) => {
      const parsed = parseConfig(r.exercise_type, r.config);
      const own = new Map([...readings].filter(([, b]) => b.lesson_id === r.lesson_id));
      const presented = present(r, words, own);
      const problems = [...(parsed.ok ? [] : parsed.errors), ...(parsed.ok ? presented.problems : [])];
      return { ...r, problems, presented, ready: problems.length === 0 };
    });
  }

  /** Слова словаря для упражнений: лемма, статус, значения с переводами, варианты. */
  /** approvedOnly — для релиза: только утверждённые значения и переводы (как у карточки слова). */
  async words(ids: string[], approvedOnly = false): Promise<Map<string, DictWord>> {
    if (!ids.length) return new Map();
    const rows = await this.db.query<DictWord>(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.review_status,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', se.id, 'translations',
                  (SELECT coalesce(jsonb_agg(jsonb_build_object('text', t.text, 'kind', t.kind, 'language', t.language)
                          ORDER BY t.kind DESC, t.text), '[]') FROM lang.translations t WHERE t.sense_id = se.id
                          AND (NOT $2 OR t.review_status = 'approved'))) ORDER BY se.sense_order)
                FROM lang.senses se WHERE se.lexeme_id = l.id AND (NOT $2 OR se.review_status = 'approved')), '[]') AS senses,
              coalesce((SELECT jsonb_agg(jsonb_build_object('text', v.text, 'variant_kind', v.variant_kind, 'review_status', v.review_status))
                FROM lang.lexeme_variants v WHERE v.lexeme_id = l.id), '[]') AS variants
       FROM lang.lexemes l WHERE l.id = ANY($1::uuid[])`, [ids, approvedOnly]);
    return new Map(rows.map((w) => [w.id, w]));
  }

}
