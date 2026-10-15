import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { ConflictsService } from "../conflicts/conflicts.service";
import { DbService } from "../db/db.service";
import { moveLexemeStatus } from "../dictionary/lexeme-status";
import { DecisionInput, LexemeInput, ListQueryInput, SenseInput, VariantInput } from "./review.schemas";

/** Двухбуквенные звуки крымскотатарского: фильтр «к» не должен показывать слова на «къ». */
const DIGRAPHS: Record<string, string[]> = { г: ["гъ"], к: ["къ"], н: ["нъ"], д: ["дж"] };
const USAGE_TO_VARIANT: Record<string, VariantInput["kind"]> = {
  dialect: "dialect", colloquial: "colloquial", vernacular: "vernacular", archaic: "archaic",
};
const BATCH_TIERS = ["A", "B", "F"];

interface Proposal {
  lexemes: Array<{
    homonym: string | null; lemma: string; grammar_note?: string | null; stress_positions?: number[] | null;
    entry: string; location: string; variants: Array<{ text: string; usage: string | null }>;
    senses: Array<{ order: number; ru: string[]; labels: string[]; government_ru?: string | null;
                    attestations: Array<{ candidate: string; entry: string }> }>;
  }>;
  unmapped: Array<{ candidate: string; entry: string }>;
  phrases: string[];
  candidates: string[];
}

interface GroupRow {
  id: string; group_key: string; display: string; tier: string; lexeme_kind: string; status: string;
  issues: string[]; proposal: Proposal;
}

@Injectable()
export class ReviewService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ConflictsService) private readonly conflicts: ConflictsService,
  ) {}

  // ------------------------------------------------------------------ чтение

  async summary() {
    const rows = await this.db.query<{ tier: string; status: string; total: string; clean: string }>(
      `SELECT tier, status, count(*) AS total, count(*) FILTER (WHERE cardinality(issues) = 0) AS clean
       FROM src.review_groups GROUP BY tier, status ORDER BY tier, status`);
    return rows.map((r) => ({ tier: r.tier, status: r.status, total: Number(r.total), clean: Number(r.clean) }));
  }

  async list(q: ListQueryInput) {
    const where: string[] = ["status = $1"];
    const params: unknown[] = [q.status];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q.tier) add("tier = ?", q.tier);
    if (q.clean === "true") where.push("cardinality(issues) = 0");
    if (q.clean === "false") where.push("cardinality(issues) > 0");
    if (q.source) add("? = ANY(sources)", q.source);
    if (q.letter) {
      const l = q.letter.toLowerCase();
      add("group_key LIKE ?", `${l}%`);
      for (const d of DIGRAPHS[l] ?? []) add("group_key NOT LIKE ?", `${d}%`);
    }
    if (q.q) {
      // Слово с начала написания или русский перевод в предложенных значениях.
      const term = q.q.toLowerCase();
      params.push(`${term}%`);
      const byKey = params.length;
      params.push(`$.lexemes[*].senses[*].ru[*] ? (@ like_regex ${JSON.stringify(escapeRegex(term))} flag "i")`);
      where.push(`(group_key LIKE $${byKey} OR proposal @? $${params.length}::jsonpath)`);
    }
    params.push(q.limit, q.offset);
    const rows = await this.db.query(
      `SELECT id, group_key, display, tier, lexeme_kind, sources, source_count, homonyms, total_senses,
              confirmed_senses, issues, status,
              (SELECT string_agg(s.ru, '; ') FROM (
                 SELECT array_to_string(ARRAY(SELECT jsonb_array_elements_text(sense->'ru')), ', ') AS ru
                 FROM jsonb_array_elements(proposal->'lexemes') lx, jsonb_array_elements(lx->'senses') sense LIMIT 4) s) AS senses_preview,
              count(*) OVER () AS total
       FROM src.review_groups WHERE ${where.join(" AND ")}
       ORDER BY group_key LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const total = rows.length ? Number(rows[0].total) : 0;
    return { total, items: rows.map(({ total: _t, ...r }) => r) };
  }

  async get(id: string) {
    const [g] = await this.db.query(
      `SELECT id, group_key, display, tier, lexeme_kind, sources, source_count, candidate_count, homonyms,
              total_senses, confirmed_senses, issues, proposal, status, generator_version, generated_at
       FROM src.review_groups WHERE id = $1`, [id]);
    if (!g) throw new NotFoundException("Группа не найдена");
    const p = g.proposal as Proposal;
    const entryIds = new Set<string>();
    for (const lx of p.lexemes) {
      if (lx.entry) entryIds.add(lx.entry);
      for (const s of lx.senses) for (const a of s.attestations) entryIds.add(a.entry);
    }
    for (const a of p.unmapped) entryIds.add(a.entry);
    const entries = await this.db.query(
      `SELECT e.id, s.title AS source, s.content_type, f.edition_date::text AS edition_date, f.covers, e.location, e.section,
              e.headword_raw, e.body_raw, e.parse_status, e.parse_issues
       FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
       JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
       WHERE e.id = ANY($1::uuid[])`, [[...entryIds]]);
    const phrases = p.phrases.length ? await this.db.query(
      `SELECT id, display, tier, status FROM src.review_groups WHERE group_key = ANY($1) ORDER BY group_key`, [p.phrases]) : [];
    const decisions = await this.db.query(
      `SELECT d.id, d.action, d.in_batch, d.decided_at, d.note, d.lexeme_ids, u.display_name AS decided_by
       FROM src.review_decisions d JOIN learn.users u ON u.id = d.decided_by WHERE d.group_id = $1 ORDER BY d.decided_at`, [id]);
    return { ...g, entries, phrases, decisions };
  }

  async searchLexemes(q: string) {
    if (!q.trim()) return [];
    return this.db.query(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.lexeme_kind, l.homonym_index, l.review_status,
              (SELECT string_agg(t.text, ', ' ORDER BY s.sense_order, t.text) FROM lang.senses s
               JOIN lang.translations t ON t.sense_id = s.id WHERE s.lexeme_id = l.id) AS translations
       FROM lang.lexemes l WHERE l.language = 'kt' AND (l.lemma_cyrillic ILIKE $1 OR l.lemma_cyrillic % $2)
       ORDER BY similarity(l.lemma_cyrillic, $2) DESC, l.lemma_cyrillic LIMIT 20`,
      [`${q.trim()}%`, q.trim()]);
  }

  // ------------------------------------------------------------------ решения

  async decide(groupId: string, input: DecisionInput, actor: Actor, inBatch = false) {
    return this.db.tx(actor.id, async (c) => {
      const g = await this.lockGroup(c, groupId);
      if (!["pending", "postponed"].includes(g.status)) {
        throw new ConflictException(`По группе «${g.display}» уже есть решение (${g.status})`);
      }
      const groupCandidates = new Set(g.proposal.candidates ?? []);
      const checkAttestations = (senses: SenseInput[]) => {
        for (const s of senses) for (const cid of s.attestations) {
          if (!groupCandidates.has(cid)) throw new BadRequestException(`Свидетельство ${cid} не из этой группы`);
        }
      };
      let lexemeIds: string[] = [];
      let newStatus = g.status;
      let resolution: string | null = null;

      if (input.action === "create") {
        const entries = new Set(g.proposal.lexemes.map((l) => l.entry));
        for (const lx of input.lexemes) {
          checkAttestations(lx.senses);
          if (lx.source_entry && !entries.has(lx.source_entry)) throw new BadRequestException("Заглавная статья не из этой группы");
          lexemeIds.push(await this.createLexeme(c, lx, actor));
        }
        newStatus = "decided";
        resolution = "created_new";
      } else if (input.action === "merge") {
        checkAttestations(input.senses);
        await this.mergeIntoLexeme(c, input.target_lexeme_id, input.senses, input.variants, actor);
        lexemeIds = [input.target_lexeme_id];
        newStatus = "decided";
        resolution = "merged";
      } else if (input.action === "postpone") {
        newStatus = "postponed";
      } else {
        newStatus = "rejected";
        resolution = "rejected";
      }

      if (resolution) {
        await c.query(
          `UPDATE src.lexeme_candidates SET resolution_status = $2, resolved_lexeme_id = $3, resolved_by = $4, resolved_at = now()
           WHERE id = ANY($1::uuid[])`, [[...groupCandidates], resolution, lexemeIds[0] ?? null, actor.id]);
      }
      const [d] = (await c.query(
        `INSERT INTO src.review_decisions(group_id, action, payload, lexeme_ids, in_batch, decided_by, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [groupId, input.action, JSON.stringify(input), lexemeIds.length ? lexemeIds : null, inBatch, actor.id,
         "note" in input ? input.note ?? null : null])).rows;
      await c.query("UPDATE src.review_groups SET status = $2, updated_at = now() WHERE id = $1", [groupId, newStatus]);
      // Расхождения (этап 3, шаг 3) — после записи решения: правило «не привязано» читает его payload.
      for (const lexemeId of lexemeIds) await this.conflicts.detect(c, lexemeId, actor);
      await c.query(
        `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, $2, 'src.review_groups', $3, $4)`,
        [actor.id, `review.${input.action}`, groupId, JSON.stringify({ group: g.group_key, lexeme_ids: lexemeIds, in_batch: inBatch })]);
      return { decision_id: d.id, status: newStatus, lexeme_ids: lexemeIds };
    });
  }

  /** Пакет: только чистые группы уровней А, Б, Ф (решение владельца 2026-10-14). */
  async batchConfirm(groupIds: string[], actor: Actor) {
    const results: Array<{ group_id: string; ok: boolean; lexeme_ids?: string[]; error?: string }> = [];
    for (const id of groupIds) {
      try {
        const [g] = await this.db.query<GroupRow>(
          "SELECT id, group_key, display, tier, lexeme_kind, status, issues, proposal FROM src.review_groups WHERE id = $1", [id]);
        if (!g) throw new NotFoundException("Группа не найдена");
        if (g.issues.length) throw new ConflictException(`Есть замечания (${g.issues.join(", ")}) — только через карточку`);
        if (!BATCH_TIERS.includes(g.tier)) throw new ConflictException("Этот уровень подтверждается только через карточку");
        const res = await this.decide(id, { action: "create", lexemes: proposalAsDecision(g), note: null }, actor, true);
        results.push({ group_id: id, ok: true, lexeme_ids: res.lexeme_ids });
      } catch (e) {
        results.push({ group_id: id, ok: false, error: (e as Error).message });
      }
    }
    return { confirmed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  // ------------------------------------------------------------------ запись в lang.*

  private async lockGroup(c: PoolClient, id: string): Promise<GroupRow> {
    const { rows } = await c.query<GroupRow>(
      "SELECT id, group_key, display, tier, lexeme_kind, status, issues, proposal FROM src.review_groups WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new NotFoundException("Группа не найдена");
    return rows[0];
  }

  private async createLexeme(c: PoolClient, lx: LexemeInput, actor: Actor): Promise<string> {
    const existing = await c.query(
      `SELECT id FROM lang.lexemes WHERE language = 'kt' AND lemma_cyrillic = $1 AND lexeme_kind = $2
         AND coalesce(homonym_index, 0) = coalesce($3::int, 0)`, [lx.lemma, lx.lexeme_kind, lx.homonym_index ?? null]);
    if (existing.rows[0]) {
      throw new ConflictException({ message: `Слово «${lx.lemma}» уже есть в словаре — объедините или укажите номер омонима`,
                                    existing_lexeme_id: existing.rows[0].id });
    }
    const { rows } = await c.query(
      `INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, homonym_index, stress_positions, grammar_note, review_status)
       VALUES ('kt', $1, $2, $3, $4, $5, 'imported') RETURNING *`,
      [lx.lemma, lx.lexeme_kind, lx.homonym_index ?? null, lx.stress_positions ?? null, lx.grammar_note ?? null]);
    const lexeme = rows[0];
    await this.revision(c, "lang.lexemes", lexeme, actor);
    if (lx.source_entry) await this.attest(c, { lexeme_id: lexeme.id }, lx.source_entry, null);
    await this.addVariants(c, lexeme.id, lx.variants, actor);
    await this.addSenses(c, lexeme.id, lx.senses, 1, actor);
    return lexeme.id;
  }

  private async mergeIntoLexeme(c: PoolClient, lexemeId: string, senses: SenseInput[], variants: VariantInput[], actor: Actor) {
    // FOR UPDATE нельзя вместе с GROUP BY — сначала блокируем слово, потом считаем значения.
    const locked = await c.query("SELECT id FROM lang.lexemes WHERE id = $1 AND language = 'kt' FOR UPDATE", [lexemeId]);
    if (!locked.rows[0]) throw new NotFoundException("Слово для объединения не найдено");
    const { rows } = await c.query("SELECT coalesce(max(sense_order), 0) AS last FROM lang.senses WHERE lexeme_id = $1", [lexemeId]);
    await this.addVariants(c, lexemeId, variants, actor);
    await this.addSenses(c, lexemeId, senses, Number(rows[0].last) + 1, actor);
    // Новые значения у проверенного или утверждённого слова — снова к проверяющему (как правка, решение 5);
    // иначе утверждённое слово ушло бы ученику с непроверенными значениями.
    await moveLexemeStatus(c, lexemeId, ["verified", "approved"], "imported", actor);
  }

  private async addVariants(c: PoolClient, lexemeId: string, variants: VariantInput[], actor: Actor) {
    for (const v of variants) {
      const { rows } = await c.query(
        `INSERT INTO lang.lexeme_variants(lexeme_id, text, variant_kind, review_status) VALUES ($1, $2, $3, 'imported') RETURNING *`,
        [lexemeId, v.text, v.kind]);
      await this.revision(c, "lang.lexeme_variants", rows[0], actor);
    }
  }

  private async addSenses(c: PoolClient, lexemeId: string, senses: SenseInput[], firstOrder: number, actor: Actor) {
    for (const [i, s] of senses.entries()) {
      const { rows } = await c.query(
        `INSERT INTO lang.senses(lexeme_id, sense_order, gloss_ru, government_ru, labels_raw, review_status)
         VALUES ($1, $2, $3, $4, $5, 'imported') RETURNING *`,
        [lexemeId, firstOrder + i, s.gloss_ru ?? null, s.government_ru ?? null, s.labels.length ? s.labels : null]);
      const sense = rows[0];
      await this.revision(c, "lang.senses", sense, actor);
      for (const [j, text] of s.ru.entries()) {
        const t = await c.query(
          `INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', $2, $3, 'imported') RETURNING *`,
          [sense.id, text, j === 0 ? "primary" : "accepted"]);
        await this.revision(c, "lang.translations", t.rows[0], actor);
      }
      if (s.attestations.length) {
        const { rows: cands } = await c.query<{ entry: string }>(
          `SELECT DISTINCT es.source_entry_id AS entry FROM src.lexeme_candidates lc
           JOIN src.entry_senses es ON es.id = lc.entry_sense_id WHERE lc.id = ANY($1::uuid[])`, [s.attestations]);
        for (const cand of cands) await this.attest(c, { sense_id: sense.id }, cand.entry, null);
      }
    }
  }

  /** Свидетельство: какая запись источника подтверждает слово или значение (lang.attestations). */
  private async attest(c: PoolClient, target: { lexeme_id?: string; sense_id?: string }, entryId: string, kind: string | null) {
    await c.query(
      `INSERT INTO lang.attestations(source_id, source_entry_id, lexeme_id, sense_id, attestation_kind, edition_role)
       SELECT f.source_id, e.id, $2, $3, coalesce($4, 'direct'), f.edition_role
       FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
       JOIN src.source_files f ON f.id = b.source_file_id WHERE e.id = $1`,
      [entryId, target.lexeme_id ?? null, target.sense_id ?? null, kind]);
  }

  private async revision(c: PoolClient, table: string, row: { id: string }, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       VALUES ($1, $2, 1, 'human', $3, NULL, $4)`, [table, row.id, actor.id, JSON.stringify(row)]);
  }
}

/** Предложение «как есть» → решение «создать» (для пакетного подтверждения чистых групп). */
export function proposalAsDecision(g: Pick<GroupRow, "lexeme_kind" | "proposal" | "display">): LexemeInput[] {
  return g.proposal.lexemes.map((lx) => ({
    lemma: lx.lemma || g.display,
    lexeme_kind: g.lexeme_kind as LexemeInput["lexeme_kind"],
    homonym_index: lx.homonym ? Number(lx.homonym) || null : null,
    grammar_note: lx.grammar_note ?? null,
    stress_positions: lx.stress_positions?.length ? lx.stress_positions : null,
    variants: (lx.variants ?? []).map((v) => ({ text: v.text, kind: USAGE_TO_VARIANT[v.usage ?? ""] ?? "alternative" })),
    senses: lx.senses.map((s) => ({
      ru: s.ru, labels: s.labels ?? [], government_ru: s.government_ru ?? null, gloss_ru: null,
      attestations: s.attestations.map((a) => a.candidate),
    })),
    source_entry: lx.entry ?? null,
  }));
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
