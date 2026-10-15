import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { DICT_APPROVE, DICT_VERIFY } from "../auth/roles";
import { DbService } from "../db/db.service";
import { DictListQueryInput, ReviewInput } from "./dictionary.schemas";

/** Двухбуквенные звуки: фильтр «к» не показывает слова на «къ» (как в очереди). */
const DIGRAPHS: Record<string, string[]> = { г: ["гъ"], к: ["къ"], н: ["нъ"], д: ["дж"] };

/** Код источника — тот же, что в очереди (apps/import-worker/qirim_import/proposals.py, SOURCE_CODE). */
const SRC_CODE = `CASE
  WHEN s.content_type = 'general_dictionary' AND s.direction = 'multilingual' THEN 'KR'
  WHEN s.content_type = 'general_dictionary' AND s.direction = 'ru_to_kt' THEN 'RK'
  WHEN s.content_type = 'terminology' THEN 'TS'
  WHEN s.content_type = 'phraseology' THEN 'FS'
  WHEN s.content_type = 'lessons' THEN 'UR'
  WHEN s.content_type = 'speech_culture' THEN 'SC'
  WHEN s.content_type = 'etiquette' THEN 'ET' END`;

/** Все свидетельства слова: у самого слова, его значений и переводов. */
const LEXEME_ATTESTATIONS = `(a.lexeme_id = l.id
  OR a.sense_id IN (SELECT id FROM lang.senses WHERE lexeme_id = l.id)
  OR a.translation_id IN (SELECT t.id FROM lang.translations t JOIN lang.senses se ON se.id = t.sense_id WHERE se.lexeme_id = l.id))`;

const OPEN_CONFLICTS = `(SELECT count(*)::int FROM lang.conflicts c WHERE c.status = 'open'
  AND (c.lexeme_id = l.id OR c.sense_id IN (SELECT id FROM lang.senses WHERE lexeme_id = l.id)))`;

/** Решение в очереди, которым слово создано или дополнено — по нему работает правило четырёх глаз. */
const DECIDED = `(SELECT jsonb_build_object('by', u.display_name, 'by_id', u.id, 'at', d.decided_at, 'in_batch', d.in_batch,
          'group_id', d.group_id)
   FROM src.review_decisions d JOIN learn.users u ON u.id = d.decided_by
   WHERE l.id = ANY(d.lexeme_ids) AND d.action IN ('create', 'merge') ORDER BY d.decided_at LIMIT 1)`;

interface LexemeRow {
  id: string; lemma: string; review_status: string; lexeme_kind: string; homonym_index: number | null;
}

@Injectable()
export class DictionaryService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  // ------------------------------------------------------------------ чтение

  async summary() {
    const rows = await this.db.query<{ status: string; total: string }>(
      `SELECT review_status AS status, count(*) AS total FROM lang.lexemes WHERE language = 'kt' GROUP BY 1`);
    return Object.fromEntries(["imported", "needs_review", "verified", "approved", "draft"].map((s) =>
      [s, Number(rows.find((r) => r.status === s)?.total ?? 0)]));
  }

  async list(q: DictListQueryInput) {
    const where = ["l.language = 'kt'"];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replaceAll("?", `$${params.length}`));
    };
    if (q.status !== "all") add("l.review_status = ?", q.status);
    if (q.kind) add("l.lexeme_kind = ?", q.kind);
    if (q.letter) {
      const letter = q.letter.toLowerCase();
      add("lower(l.lemma_cyrillic) LIKE ?", `${letter}%`);
      for (const d of DIGRAPHS[letter] ?? []) add("lower(l.lemma_cyrillic) NOT LIKE ?", `${d}%`);
    }
    if (q.q) {
      const term = q.q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`);
      add(`(lower(l.lemma_cyrillic) LIKE ? || '%' OR EXISTS (
             SELECT 1 FROM lang.senses se JOIN lang.translations t ON t.sense_id = se.id
             WHERE se.lexeme_id = l.id AND lower(t.text) LIKE '%' || ? || '%'))`, term);
    }
    if (q.source) add(`EXISTS (SELECT 1 FROM lang.attestations a JOIN src.sources s ON s.id = a.source_id
                         WHERE ${LEXEME_ATTESTATIONS} AND ${SRC_CODE} = ?)`, q.source);
    if (q.decided_by) add(`EXISTS (SELECT 1 FROM src.review_decisions d
                             WHERE l.id = ANY(d.lexeme_ids) AND d.decided_by = ? AND d.action IN ('create', 'merge'))`, q.decided_by);
    params.push(q.limit, q.offset);
    const rows = await this.db.query(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.lexeme_kind, l.homonym_index, l.review_status,
              (SELECT count(*)::int FROM lang.senses se WHERE se.lexeme_id = l.id) AS sense_count,
              (SELECT count(*)::int FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'needs_review') AS returned_senses,
              (SELECT string_agg(x.ru, '; ' ORDER BY x.sense_order) FROM (
                 SELECT se.sense_order, string_agg(t.text, ', ' ORDER BY t.kind DESC, t.text) AS ru
                 FROM lang.senses se JOIN lang.translations t ON t.sense_id = se.id
                 WHERE se.lexeme_id = l.id GROUP BY se.sense_order ORDER BY se.sense_order LIMIT 4) x) AS senses_preview,
              (SELECT array_agg(DISTINCT code ORDER BY code) FROM (
                 SELECT ${SRC_CODE} AS code FROM lang.attestations a JOIN src.sources s ON s.id = a.source_id
                 WHERE ${LEXEME_ATTESTATIONS}) x WHERE code IS NOT NULL) AS sources,
              ${OPEN_CONFLICTS} AS open_conflicts,
              ${DECIDED} AS decided,
              (SELECT jsonb_build_object('action', ra.action, 'by', u.display_name, 'at', ra.created_at)
                 FROM lang.review_actions ra JOIN learn.users u ON u.id = ra.actor_id
                 WHERE ra.lexeme_id = l.id ORDER BY ra.created_at DESC LIMIT 1) AS last_review,
              count(*) OVER () AS total
       FROM lang.lexemes l WHERE ${where.join(" AND ")}
       ORDER BY l.lemma_cyrillic, l.homonym_index NULLS FIRST
       LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const total = rows.length ? Number(rows[0].total) : 0;
    return { total, items: rows.map(({ total: _t, ...r }) => r) };
  }

  async get(id: string, actor: Actor) {
    const [lx] = await this.db.query<{
      review_status: string; open_conflicts: number; decided: { by_id: string } | null; [key: string]: unknown;
    }>(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.lexeme_kind, l.homonym_index, l.grammar_note, l.stress_positions,
              l.review_status, l.created_at, l.updated_at, ${OPEN_CONFLICTS} AS open_conflicts, ${DECIDED} AS decided
       FROM lang.lexemes l WHERE l.id = $1 AND l.language = 'kt'`, [id]);
    if (!lx) throw new NotFoundException("Слово не найдено");
    const variants = await this.db.query(
      `SELECT id, text, variant_kind, review_status FROM lang.lexeme_variants WHERE lexeme_id = $1 ORDER BY text`, [id]);
    const senses = await this.db.query<{ review_status: string; [key: string]: unknown }>(
      `SELECT se.id, se.sense_order, se.gloss_ru, se.government_ru, se.labels_raw, se.review_status,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'text', t.text, 'kind', t.kind,
                         'review_status', t.review_status) ORDER BY t.kind DESC, t.text)
                        FROM lang.translations t WHERE t.sense_id = se.id), '[]') AS translations
       FROM lang.senses se WHERE se.lexeme_id = $1 ORDER BY se.sense_order`, [id]);
    const attestations = await this.db.query(
      `SELECT a.id, a.lexeme_id, a.sense_id, a.translation_id, ${SRC_CODE} AS src, s.title AS source,
              e.id AS entry_id, e.headword_raw, e.location, e.parse_status
       FROM lang.attestations a JOIN src.sources s ON s.id = a.source_id
       LEFT JOIN src.source_entries e ON e.id = a.source_entry_id
       JOIN lang.lexemes l ON l.id = $1
       WHERE ${LEXEME_ATTESTATIONS}
       ORDER BY src, e.location`, [id]);
    const reviews = await this.db.query(
      `SELECT ra.id, ra.action, ra.sense_ids, ra.note, ra.in_batch, ra.created_at, u.display_name AS by
       FROM lang.review_actions ra JOIN learn.users u ON u.id = ra.actor_id WHERE ra.lexeme_id = $1 ORDER BY ra.created_at`, [id]);
    const revisions = await this.db.query(
      `SELECT r.entity_table, r.entity_id, r.version, r.actor_type, r.changed_at, r.old_value, r.new_value,
              u.display_name AS by
       FROM ops.revisions r LEFT JOIN learn.users u ON u.id = r.actor_id
       WHERE r.entity_id = $1
          OR r.entity_id IN (SELECT id FROM lang.lexeme_variants WHERE lexeme_id = $1)
          OR r.entity_id IN (SELECT id FROM lang.senses WHERE lexeme_id = $1)
          OR r.entity_id IN (SELECT t.id FROM lang.translations t JOIN lang.senses se ON se.id = t.sense_id WHERE se.lexeme_id = $1)
       ORDER BY r.changed_at, r.entity_table, r.version`, [id]);
    return { ...lx, variants, senses, attestations, reviews, revisions, can: this.permissions(lx, senses, actor) };
  }

  /** Что текущий сотрудник может сделать со словом — кнопки в админке (API всё равно проверяет сам). */
  private permissions(
    lx: { review_status: string; open_conflicts: number; decided: { by_id: string } | null },
    senses: Array<{ review_status: string }>, actor: Actor,
  ) {
    const verifier = DICT_VERIFY.includes(actor.role);
    const ownDecision = lx.decided?.by_id === actor.id;
    const returned = senses.some((s) => s.review_status === "needs_review");
    return {
      verify: verifier && lx.review_status === "imported" && !ownDecision && !returned,
      return: verifier && ["imported", "verified"].includes(lx.review_status),
      approve: DICT_APPROVE.includes(actor.role) && lx.review_status === "verified" && lx.open_conflicts === 0,
      own_decision: ownDecision,
    };
  }

  // ------------------------------------------------------------------ проверка

  async review(id: string, input: ReviewInput, actor: Actor, inBatch = false) {
    return this.db.tx(actor.id, async (c) => {
      const { rows } = await c.query<LexemeRow & { open_conflicts: number; decided_by: string[] }>(
        `SELECT l.id, l.lemma_cyrillic AS lemma, l.review_status, l.lexeme_kind, l.homonym_index, ${OPEN_CONFLICTS} AS open_conflicts,
                ARRAY(SELECT d.decided_by::text FROM src.review_decisions d
                      WHERE l.id = ANY(d.lexeme_ids) AND d.action IN ('create', 'merge')) AS decided_by
         FROM lang.lexemes l WHERE l.id = $1 AND l.language = 'kt' FOR UPDATE OF l`, [id]);
      const lx = rows[0];
      if (!lx) throw new NotFoundException("Слово не найдено");

      if (input.action === "verify") {
        if (!DICT_VERIFY.includes(actor.role)) throw new ForbiddenException("Проверяет проверяющий");
        if (lx.review_status !== "imported") throw new ConflictException(`«${lx.lemma}» сейчас не ждёт проверки (${lx.review_status})`);
        if (lx.decided_by.includes(actor.id)) {
          throw new ForbiddenException(`По «${lx.lemma}» решение принимали вы — проверить должен другой проверяющий`);
        }
        const returned = await c.query("SELECT 1 FROM lang.senses WHERE lexeme_id = $1 AND review_status = 'needs_review'", [id]);
        if (returned.rowCount) throw new ConflictException("Есть значения, возвращённые на доработку — сначала их исправит редактор");
        await this.setStatus(c, id, ["imported"], "verified", actor);
      } else if (input.action === "approve") {
        if (!DICT_APPROVE.includes(actor.role)) throw new ForbiddenException("Утверждает только владелец");
        if (lx.review_status !== "verified") throw new ConflictException(`«${lx.lemma}» ещё не проверено (${lx.review_status})`);
        if (lx.open_conflicts) throw new ConflictException(`У «${lx.lemma}» открыты расхождения: ${lx.open_conflicts}`);
        await this.setStatus(c, id, ["verified"], "approved", actor);
      } else {
        if (!DICT_VERIFY.includes(actor.role)) throw new ForbiddenException("Возвращает на доработку проверяющий");
        if (!["imported", "verified"].includes(lx.review_status)) {
          throw new ConflictException(`«${lx.lemma}» нельзя вернуть из статуса ${lx.review_status}`);
        }
        const senseIds = input.sense_ids ?? [];
        if (senseIds.length) {
          const own = await c.query<{ id: string }>("SELECT id FROM lang.senses WHERE lexeme_id = $1 AND id = ANY($2::uuid[])", [id, senseIds]);
          if (own.rowCount !== new Set(senseIds).size) throw new BadRequestException("Значение не из этого слова");
          const changed = await c.query<{ id: string; old: string }>(
            `UPDATE lang.senses se SET review_status = 'needs_review' FROM lang.senses old
             WHERE se.id = old.id AND se.id = ANY($1::uuid[]) RETURNING se.id, old.review_status AS old`, [senseIds]);
          for (const r of changed.rows) {
            await this.revision(c, "lang.senses", r.id, { review_status: r.old }, { review_status: "needs_review" }, actor);
          }
        }
        // Проверенное и возвращённое: значения и переводы снова «импортировано», слово — «требует проверки».
        await this.setStatus(c, id, ["verified"], "imported", actor, { lexeme: false });
        await c.query("UPDATE lang.lexemes SET review_status = 'needs_review', updated_at = now() WHERE id = $1", [id]);
        await this.revision(c, "lang.lexemes", id, { review_status: lx.review_status }, { review_status: "needs_review" }, actor);
      }

      const senseIds = input.action === "return" && input.sense_ids?.length ? input.sense_ids : null;
      const { rows: [ra] } = await c.query(
        `INSERT INTO lang.review_actions(lexeme_id, action, sense_ids, note, in_batch, actor_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [id, input.action, senseIds, input.note?.trim() || null, inBatch, actor.id]);
      await c.query(
        `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, $2, 'lang.lexemes', $3, $4)`,
        [actor.id, `dictionary.${input.action}`, id, JSON.stringify({ lemma: lx.lemma, from: lx.review_status, in_batch: inBatch, sense_ids: senseIds })]);
      const { rows: [now] } = await c.query<{ review_status: string }>("SELECT review_status FROM lang.lexemes WHERE id = $1", [id]);
      return { review_action_id: ra.id, status: now.review_status };
    });
  }

  /** Пакетное утверждение (решение 1): только проверенные и без открытых расхождений; каждое — своей транзакцией. */
  async batchApprove(ids: string[], actor: Actor) {
    if (!DICT_APPROVE.includes(actor.role)) throw new ForbiddenException("Утверждает только владелец");
    const results: Array<{ lexeme_id: string; ok: boolean; error?: string }> = [];
    for (const id of ids) {
      try {
        await this.review(id, { action: "approve", note: null }, actor, true);
        results.push({ lexeme_id: id, ok: true });
      } catch (e) {
        results.push({ lexeme_id: id, ok: false, error: (e as Error).message });
      }
    }
    return { approved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  /**
   * Статус слова и всего, что в нём (значения, переводы, варианты), из `from` в `to` — с ревизией на
   * каждую изменённую строку. Значения «требует проверки» не трогаются: их сначала правит редактор.
   */
  private async setStatus(c: PoolClient, id: string, from: string[], to: string, actor: Actor, opts = { lexeme: true }) {
    const changes: Array<{ table: string; rows: Array<{ id: string }> }> = [];
    if (opts.lexeme) {
      changes.push({ table: "lang.lexemes", rows: (await c.query(
        "UPDATE lang.lexemes SET review_status = $3, updated_at = now() WHERE id = $1 AND review_status = ANY($2) RETURNING id",
        [id, from, to])).rows });
    }
    changes.push({ table: "lang.senses", rows: (await c.query(
      "UPDATE lang.senses SET review_status = $3 WHERE lexeme_id = $1 AND review_status = ANY($2) RETURNING id", [id, from, to])).rows });
    changes.push({ table: "lang.translations", rows: (await c.query(
      `UPDATE lang.translations t SET review_status = $3 FROM lang.senses se
       WHERE t.sense_id = se.id AND se.lexeme_id = $1 AND t.review_status = ANY($2) AND se.review_status <> 'needs_review'
       RETURNING t.id`, [id, from, to])).rows });
    changes.push({ table: "lang.lexeme_variants", rows: (await c.query(
      "UPDATE lang.lexeme_variants SET review_status = $3 WHERE lexeme_id = $1 AND review_status = ANY($2) RETURNING id", [id, from, to])).rows });
    for (const { table, rows } of changes) {
      for (const r of rows) await this.revision(c, table, r.id, { review_status: from.length === 1 ? from[0] : from }, { review_status: to }, actor);
    }
  }

  private async revision(c: PoolClient, table: string, entityId: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       SELECT $1, $2, coalesce(max(version), 0) + 1, 'human', $3, $4, $5 FROM ops.revisions WHERE entity_table = $1 AND entity_id = $2`,
      [table, entityId, actor.id, JSON.stringify(oldValue), JSON.stringify(newValue)]);
  }
}
