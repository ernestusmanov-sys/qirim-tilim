import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { DICT_APPROVE, DICT_EDIT, DICT_VERIFY } from "../auth/roles";
import { DbService } from "../db/db.service";
import { DictListQueryInput, EditInput, ReviewInput } from "./dictionary.schemas";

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

/** Четыре глаза (0010, 0011): кто правил слово — не проверяет; кто последним проверил — не утверждает. */
const EDITED_BY = `ARRAY(SELECT DISTINCT ra.actor_id::text FROM lang.review_actions ra WHERE ra.lexeme_id = l.id AND ra.action = 'edit')`;
const LAST_VERIFIER = `(SELECT ra.actor_id::text FROM lang.review_actions ra
   WHERE ra.lexeme_id = l.id AND ra.action = 'verify' ORDER BY ra.created_at DESC LIMIT 1)`;

type FourEyes = { decided: { by_id: string } | null; edited_by: string[]; last_verifier: string | null };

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
    const [row] = await this.db.query<FourEyes & { review_status: string; open_conflicts: number; [key: string]: unknown }>(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.lexeme_kind, l.homonym_index, l.grammar_note, l.stress_positions,
              l.review_status, l.created_at, l.updated_at, ${OPEN_CONFLICTS} AS open_conflicts, ${DECIDED} AS decided,
              ${EDITED_BY} AS edited_by, ${LAST_VERIFIER} AS last_verifier
       FROM lang.lexemes l WHERE l.id = $1 AND l.language = 'kt'`, [id]);
    if (!row) throw new NotFoundException("Слово не найдено");
    const lx: Record<string, unknown> = { ...row };
    delete lx.edited_by;
    delete lx.last_verifier;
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
    return { ...lx, variants, senses, attestations, reviews, revisions, can: this.permissions(row, senses, actor) };
  }

  /** Что текущий сотрудник может сделать со словом — кнопки в админке (API всё равно проверяет сам). */
  private permissions(
    lx: FourEyes & { review_status: string; open_conflicts: number },
    senses: Array<{ review_status: string }>, actor: Actor,
  ) {
    const verifier = DICT_VERIFY.includes(actor.role);
    const ownDecision = lx.decided?.by_id === actor.id;
    const ownEdit = lx.edited_by.includes(actor.id);
    const ownVerify = lx.last_verifier === actor.id;
    const returned = senses.some((s) => s.review_status === "needs_review");
    return {
      verify: verifier && lx.review_status === "imported" && !ownDecision && !ownEdit && !returned,
      return: verifier && ["imported", "verified"].includes(lx.review_status),
      approve: DICT_APPROVE.includes(actor.role) && lx.review_status === "verified" && lx.open_conflicts === 0 && !ownVerify,
      edit: DICT_EDIT.includes(actor.role),
      own_decision: ownDecision,
      own_edit: ownEdit,
      own_verify: ownVerify,
    };
  }

  // ------------------------------------------------------------------ проверка

  async review(id: string, input: ReviewInput, actor: Actor, inBatch = false) {
    return this.db.tx(actor.id, async (c) => {
      const { rows } = await c.query<LexemeRow & { open_conflicts: number; decided_by: string[]; edited_by: string[]; last_verifier: string | null }>(
        `SELECT l.id, l.lemma_cyrillic AS lemma, l.review_status, l.lexeme_kind, l.homonym_index, ${OPEN_CONFLICTS} AS open_conflicts,
                ARRAY(SELECT d.decided_by::text FROM src.review_decisions d
                      WHERE l.id = ANY(d.lexeme_ids) AND d.action IN ('create', 'merge')) AS decided_by,
                ${EDITED_BY} AS edited_by, ${LAST_VERIFIER} AS last_verifier
         FROM lang.lexemes l WHERE l.id = $1 AND l.language = 'kt' FOR UPDATE OF l`, [id]);
      const lx = rows[0];
      if (!lx) throw new NotFoundException("Слово не найдено");

      if (input.action === "verify") {
        if (!DICT_VERIFY.includes(actor.role)) throw new ForbiddenException("Проверяет проверяющий");
        if (lx.review_status !== "imported") throw new ConflictException(`«${lx.lemma}» сейчас не ждёт проверки (${lx.review_status})`);
        if (lx.decided_by.includes(actor.id)) {
          throw new ForbiddenException(`По «${lx.lemma}» решение принимали вы — проверить должен другой проверяющий`);
        }
        if (lx.edited_by.includes(actor.id)) {
          throw new ForbiddenException(`«${lx.lemma}» правили вы — проверить должен другой проверяющий`);
        }
        const returned = await c.query("SELECT 1 FROM lang.senses WHERE lexeme_id = $1 AND review_status = 'needs_review'", [id]);
        if (returned.rowCount) throw new ConflictException("Есть значения, возвращённые на доработку — сначала их исправит редактор");
        await this.setStatus(c, id, ["imported"], "verified", actor);
      } else if (input.action === "approve") {
        if (!DICT_APPROVE.includes(actor.role)) throw new ForbiddenException("Утверждает только владелец");
        if (lx.review_status !== "verified") throw new ConflictException(`«${lx.lemma}» ещё не проверено (${lx.review_status})`);
        if (lx.open_conflicts) throw new ConflictException(`У «${lx.lemma}» открыты расхождения: ${lx.open_conflicts}`);
        if (lx.last_verifier === actor.id) {
          throw new ForbiddenException(`«${lx.lemma}» проверяли вы — утверждение и проверка должны быть у разных людей`);
        }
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

  // ------------------------------------------------------------------ правка (шаг 1б)

  /**
   * Правка слова редактором: переводы, пометы, управление, порядок значений, объединение значений,
   * варианты — одной транзакцией, ревизия на каждую изменённую строку. Свидетельства источников не
   * теряются: удалённый перевод отдаёт их своему значению, влитое значение — значению-приёмнику,
   * удалённый вариант — слову. После правки слово и всё в нём снова «импортировано» (ждёт проверяющего).
   */
  async edit(id: string, input: EditInput, actor: Actor) {
    if (!DICT_EDIT.includes(actor.role)) throw new ForbiddenException("Правит редактор");
    return this.db.tx(actor.id, async (c) => {
      const { rows: [lx] } = await c.query<{ lemma: string; review_status: string }>(
        "SELECT lemma_cyrillic AS lemma, review_status FROM lang.lexemes WHERE id = $1 AND language = 'kt' FOR UPDATE", [id]);
      if (!lx) throw new NotFoundException("Слово не найдено");
      type SenseRow = { id: string; sense_order: number; government_ru: string | null; labels_raw: string[] | null };
      type TrRow = { id: string; sense_id: string; text: string; kind: string };
      type VarRow = { id: string; text: string; variant_kind: string };
      const senses = new Map((await c.query<SenseRow>(
        "SELECT id, sense_order, government_ru, labels_raw FROM lang.senses WHERE lexeme_id = $1 FOR UPDATE", [id])).rows.map((r) => [r.id, r]));
      const trs = new Map((await c.query<TrRow>(
        `SELECT t.id, t.sense_id, t.text, t.kind FROM lang.translations t JOIN lang.senses se ON se.id = t.sense_id
         WHERE se.lexeme_id = $1 FOR UPDATE OF t`, [id])).rows.map((r) => [r.id, r]));
      const vars = new Map((await c.query<VarRow>(
        "SELECT id, text, variant_kind FROM lang.lexeme_variants WHERE lexeme_id = $1 FOR UPDATE", [id])).rows.map((r) => [r.id, r]));

      // ---- проверка входа: всё по id — из этого слова, ничего не упомянуто дважды
      const seenSense = new Set<string>();
      const mergedInto = new Map<string, number>();            // влитое значение → индекс значения-приёмника
      for (const [i, s] of input.senses.entries()) {
        for (const sid of [...(s.id ? [s.id] : []), ...s.merged_from]) {
          if (!senses.has(sid)) throw new BadRequestException("Значение не из этого слова");
          if (seenSense.has(sid)) throw new BadRequestException("Значение упомянуто дважды");
          seenSense.add(sid);
        }
        for (const m of s.merged_from) mergedInto.set(m, i);
        const texts = s.translations.map((t) => t.text.toLowerCase());
        if (new Set(texts).size !== texts.length) throw new BadRequestException(`Значение ${i + 1}: один перевод дважды`);
      }
      const keptTr = new Set<string>();
      for (const t of input.senses.flatMap((s) => s.translations)) {
        if (!t.id) continue;
        if (!trs.has(t.id)) throw new BadRequestException("Перевод не из этого слова");
        if (keptTr.has(t.id)) throw new BadRequestException("Перевод упомянут дважды");
        keptTr.add(t.id);
      }
      const keptVar = new Set<string>();
      for (const v of input.variants) {
        if (!v.id) continue;
        if (!vars.has(v.id)) throw new BadRequestException("Вариант не из этого слова");
        if (keptVar.has(v.id)) throw new BadRequestException("Вариант упомянут дважды");
        keptVar.add(v.id);
      }
      const removedSenses = [...senses.keys()].filter((sid) => !seenSense.has(sid));
      const droppedTr = [...trs.values()].filter((t) => !keptTr.has(t.id));
      if (removedSenses.length) {
        // Значение со свидетельствами не удаляется молча — только объединением (правило 2: источник не теряется).
        const { rows: [att] } = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM lang.attestations
           WHERE sense_id = ANY($1::uuid[]) OR translation_id = ANY($2::uuid[])`,
          [removedSenses, droppedTr.filter((t) => removedSenses.includes(t.sense_id)).map((t) => t.id)]);
        if (att.n) throw new BadRequestException("У удаляемого значения есть свидетельства источников — объедините его с другим значением");
      }

      let changed = 0;
      const rev = async (table: string, rowId: string, oldV: unknown, newV: unknown) => {
        changed++;
        await this.revision(c, table, rowId, oldV, newV, actor);
      };

      // ---- значения: новые, порядок, пометы, управление
      const senseIds: string[] = [];
      for (const [i, s] of input.senses.entries()) {
        const order = i + 1, labels = s.labels.length ? s.labels : null, gov = s.government_ru || null;
        if (!s.id) {
          const { rows: [n] } = await c.query(
            `INSERT INTO lang.senses(lexeme_id, sense_order, government_ru, labels_raw, review_status)
             VALUES ($1, $2, $3, $4, 'imported') RETURNING *`, [id, order, gov, labels]);
          await rev("lang.senses", n.id, null, n);
          senseIds.push(n.id);
          continue;
        }
        const old = senses.get(s.id)!;
        const diff = this.diff(old, { sense_order: order, labels_raw: labels, government_ru: gov });
        if (diff) {
          await c.query("UPDATE lang.senses SET sense_order = $2, labels_raw = $3, government_ru = $4 WHERE id = $1", [s.id, order, labels, gov]);
          await rev("lang.senses", s.id, diff.old, diff.new);
        }
        senseIds.push(s.id);
      }
      const survivor = (oldSense: string) => {
        const i = input.senses.findIndex((s) => s.id === oldSense);
        return senseIds[i >= 0 ? i : mergedInto.get(oldSense)!];
      };

      // ---- переводы: новые, правка, перенос между значениями
      for (const [i, s] of input.senses.entries()) {
        for (const t of s.translations) {
          if (!t.id) {
            const { rows: [n] } = await c.query(
              `INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', $2, $3, 'imported') RETURNING *`,
              [senseIds[i], t.text, t.kind]);
            await rev("lang.translations", n.id, null, n);
            continue;
          }
          const diff = this.diff(trs.get(t.id)!, { sense_id: senseIds[i], text: t.text, kind: t.kind });
          if (diff) {
            await c.query("UPDATE lang.translations SET sense_id = $2, text = $3, kind = $4 WHERE id = $1", [t.id, senseIds[i], t.text, t.kind]);
            await rev("lang.translations", t.id, diff.old, diff.new);
          }
        }
      }
      for (const t of droppedTr) {
        await c.query("UPDATE lang.attestations SET translation_id = NULL, sense_id = $2 WHERE translation_id = $1", [t.id, survivor(t.sense_id)]);
        await c.query("DELETE FROM lang.translations WHERE id = $1", [t.id]);
        await rev("lang.translations", t.id, t, null);
      }

      // ---- влитые и удалённые значения
      for (const [m] of mergedInto) {
        await c.query("UPDATE lang.attestations SET sense_id = $2 WHERE sense_id = $1", [m, survivor(m)]);
      }
      for (const sid of removedSenses.concat([...mergedInto.keys()])) {
        await c.query("DELETE FROM lang.senses WHERE id = $1", [sid]);
        await rev("lang.senses", sid, senses.get(sid), mergedInto.has(sid) ? { merged_into: survivor(sid) } : null);
      }

      // ---- варианты
      for (const v of input.variants) {
        if (!v.id) {
          const { rows: [n] } = await c.query(
            "INSERT INTO lang.lexeme_variants(lexeme_id, text, variant_kind, review_status) VALUES ($1, $2, $3, 'imported') RETURNING *",
            [id, v.text, v.kind]);
          await rev("lang.lexeme_variants", n.id, null, n);
          continue;
        }
        const diff = this.diff(vars.get(v.id)!, { text: v.text, variant_kind: v.kind });
        if (diff) {
          await c.query("UPDATE lang.lexeme_variants SET text = $2, variant_kind = $3 WHERE id = $1", [v.id, v.text, v.kind]);
          await rev("lang.lexeme_variants", v.id, diff.old, diff.new);
        }
      }
      for (const v of [...vars.values()].filter((x) => !keptVar.has(x.id))) {
        await c.query("UPDATE lang.attestations SET variant_id = NULL, lexeme_id = $2 WHERE variant_id = $1", [v.id, id]);
        await c.query("DELETE FROM lang.lexeme_variants WHERE id = $1", [v.id]);
        await rev("lang.lexeme_variants", v.id, v, null);
      }

      if (!changed) return { changed: 0, status: lx.review_status };

      // ---- статус: правка любого проверенного, утверждённого или возвращённого — снова к проверяющему
      for (const table of ["lang.lexemes", "lang.senses", "lang.translations", "lang.lexeme_variants"]) {
        const where = table === "lang.lexemes" ? "x.id = $1"
          : table === "lang.translations" ? "x.sense_id IN (SELECT id FROM lang.senses WHERE lexeme_id = $1)" : "x.lexeme_id = $1";
        const { rows } = await c.query<{ id: string; old: string }>(
          `UPDATE ${table} x SET review_status = 'imported' FROM ${table} o
           WHERE o.id = x.id AND ${where} AND x.review_status IN ('needs_review', 'verified', 'approved')
           RETURNING x.id, o.review_status AS old`, [id]);
        for (const r of rows) await this.revision(c, table, r.id, { review_status: r.old }, { review_status: "imported" }, actor);
      }
      await c.query("UPDATE lang.lexemes SET updated_at = now() WHERE id = $1", [id]);
      await c.query(
        "INSERT INTO lang.review_actions(lexeme_id, action, note, actor_id) VALUES ($1, 'edit', $2, $3)",
        [id, input.note?.trim() || null, actor.id]);
      await c.query(
        `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, 'dictionary.edit', 'lang.lexemes', $2, $3)`,
        [actor.id, id, JSON.stringify({ lemma: lx.lemma, from: lx.review_status, changed })]);
      return { changed, status: "imported" };
    });
  }

  /** Только изменившиеся поля — для ревизии; null, если ничего не изменилось. */
  private diff(old: object, next: Record<string, unknown>) {
    const o: Record<string, unknown> = {}, n: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(next)) {
      const before = (old as Record<string, unknown>)[k] ?? null;
      if (JSON.stringify(before) !== JSON.stringify(v ?? null)) {
        o[k] = before;
        n[k] = v ?? null;
      }
    }
    return Object.keys(n).length ? { old: o, new: n } : null;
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
      // Создание — old_value NULL, удаление — new_value NULL (SQL NULL, не jsonb 'null'), как в очереди.
      [table, entityId, actor.id, oldValue == null ? null : JSON.stringify(oldValue), newValue == null ? null : JSON.stringify(newValue)]);
  }
}
