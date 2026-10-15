import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { SourceLegalInput } from "./sources.schemas";

/** Соседние записи вокруг исходной — для контекста (статья могла разорваться при вёрстке). */
const NEIGHBOURS = 5;
const LEGAL_FIELDS = ["author", "year", "publisher", "rights_status", "license_note", "redistribution_allowed", "notes"] as const;

@Injectable()
export class SourcesService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Список источников с юридической историей (раздел 44): что, чьё, какой редакции и на каких правах. */
  async list() {
    const sources = await this.db.query(
      `SELECT s.id, s.title, s.author, s.year, s.publisher, s.content_type, s.direction, s.source_role, s.rights_status,
              s.license_note, s.redistribution_allowed, s.notes, s.created_at, s.legal_updated_at, u.display_name AS legal_updated_by,
              (SELECT count(*)::int FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
                 JOIN src.source_files f ON f.id = b.source_file_id WHERE f.source_id = s.id) AS entries,
              (SELECT count(*)::int FROM lang.attestations a WHERE a.source_id = s.id) AS attestations,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.original_name, 'edition_date', f.edition_date,
                          'edition_role', f.edition_role, 'covers', f.covers, 'format', f.format, 'uploaded_at', f.uploaded_at)
                        ORDER BY f.edition_date DESC NULLS LAST, f.original_name)
                        FROM src.source_files f WHERE f.source_id = s.id AND f.derived_from_id IS NULL), '[]') AS files
       FROM src.sources s LEFT JOIN learn.users u ON u.id = s.legal_updated_by
       ORDER BY CASE s.source_role WHEN 'primary' THEN 0 WHEN 'secondary' THEN 1 ELSE 2 END, entries DESC, s.title`);
    return { items: sources };
  }

  /** Владелец заполняет сведения об источнике; каждая правка — в ops.revisions. */
  async updateLegal(id: string, input: SourceLegalInput, actor: Actor) {
    if (actor.role !== "owner") throw new ForbiddenException("Сведения об источнике заполняет владелец");
    return this.db.tx(actor.id, async (c) => {
      const { rows: [old] } = await c.query(
        `SELECT ${LEGAL_FIELDS.join(", ")} FROM src.sources WHERE id = $1 FOR UPDATE`, [id]);
      if (!old) throw new NotFoundException("Источник не найден");
      const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
      for (const k of LEGAL_FIELDS) {
        if (JSON.stringify(old[k] ?? null) !== JSON.stringify(input[k] ?? null)) {
          before[k] = old[k] ?? null;
          after[k] = input[k] ?? null;
        }
      }
      if (!Object.keys(after).length) return { changed: 0 };
      await c.query(
        `UPDATE src.sources SET author = $2, year = $3, publisher = $4, rights_status = $5, license_note = $6,
                redistribution_allowed = $7, notes = $8, legal_updated_at = now(), legal_updated_by = $9 WHERE id = $1`,
        [id, input.author, input.year, input.publisher, input.rights_status, input.license_note, input.redistribution_allowed,
         input.notes, actor.id]);
      await c.query(
        `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
         SELECT 'src.sources', $1, coalesce(max(version), 0) + 1, 'human', $2, $3, $4 FROM ops.revisions
         WHERE entity_table = 'src.sources' AND entity_id = $1`, [id, actor.id, JSON.stringify(before), JSON.stringify(after)]);
      await c.query(
        `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, 'source.legal', 'src.sources', $2, $3)`,
        [actor.id, id, JSON.stringify(after)]);
      return { changed: Object.keys(after).length };
    });
  }

  /**
   * Режим «Источник» (разделы 33, 44): запись как в оригинале — с оформлением (спаны B/I),
   * соседние записи ±5, файл, редакция, место, статус разбора и его замечания, слова со ссылкой на неё.
   */
  async entry(id: string) {
    const [e] = await this.db.query<{ import_batch_id: string; ordinal: number; [key: string]: unknown }>(
      `SELECT e.id, e.import_batch_id, e.ordinal, e.headword_raw, e.body_raw, e.headword_spans, e.body_spans, e.location, e.page,
              e.section, e.entry_kind, e.parse_status, e.parse_notes, e.parse_issues, e.duplicate_of_id,
              f.original_name AS file, f.edition_date::text AS edition_date, f.edition_role, f.covers, f.archive_path,
              s.id AS source_id, s.title AS source, s.author, s.content_type, s.direction, s.source_role
       FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
       JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
       WHERE e.id = $1`, [id]);
    if (!e) throw new NotFoundException("Запись источника не найдена");
    const neighbours = await this.db.query(
      `SELECT id, ordinal, headword_raw, left(body_raw, 160) AS body_preview, location, parse_status
       FROM src.source_entries WHERE import_batch_id = $1 AND ordinal BETWEEN $2 AND $3 ORDER BY ordinal`,
      [e.import_batch_id, e.ordinal - NEIGHBOURS, e.ordinal + NEIGHBOURS]);
    const lexemes = await this.db.query(
      `SELECT DISTINCT l.id, l.lemma_cyrillic AS lemma, l.review_status,
              CASE WHEN a.lexeme_id IS NOT NULL THEN 'lexeme' WHEN a.translation_id IS NOT NULL THEN 'translation' ELSE 'sense' END AS level,
              coalesce(se.sense_order, ts.sense_order) AS sense_order
       FROM lang.attestations a
       LEFT JOIN lang.senses se ON se.id = a.sense_id
       LEFT JOIN lang.translations t ON t.id = a.translation_id
       LEFT JOIN lang.senses ts ON ts.id = t.sense_id
       JOIN lang.lexemes l ON l.id = coalesce(a.lexeme_id, se.lexeme_id, ts.lexeme_id)
       WHERE a.source_entry_id = $1 ORDER BY l.lemma_cyrillic, sense_order NULLS FIRST`, [id]);
    return { ...e, neighbours, lexemes };
  }
}
