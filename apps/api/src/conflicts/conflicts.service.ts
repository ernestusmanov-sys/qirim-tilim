import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { REVIEW_DECIDE } from "../auth/roles";
import { DbService } from "../db/db.service";
import { moveLexemeStatus } from "../dictionary/lexeme-status";
import { ConflictListQueryInput, ConflictRule, ResolveInput, RULE_OPTIONS } from "./conflicts.schemas";

const SRC_SHORT: Record<string, string> = { KR: "КР", RK: "РК", TS: "ТС", FS: "ФС", UR: "УР", SC: "КР-П", ET: "ЭТ" };

/** Пометы употребления (правило label): как пишет источник, без точки → как в словаре. */
const USAGE_LABELS: Record<string, string> = { диал: "диал.", уст: "уст.", устар: "уст.", разг: "разг.", прост: "прост." };
/** Поле usage свидетельства (генератор предложений) → помета. */
const USAGE_CODES: Record<string, string> = { dialect: "диал.", archaic: "уст.", colloquial: "разг.", vernacular: "прост." };

/** Сравнение текстов перевода: без ударений, регистра, ё/е, лишних пробелов и краевой пунктуации. */
export const normText = (s: string) => s.normalize("NFD").replace(/́/g, "").normalize("NFC").toLowerCase()
  .replace(/ё/g, "е").replace(/\s+/g, " ").replace(/^[\s.,;:]+|[\s.,;:]+$/g, "");

export function usageLabels(labels: string[] | null | undefined, usage?: string | null): string[] {
  const out = new Set<string>();
  for (const l of labels ?? []) {
    const k = l.trim().toLowerCase().replace(/\.$/, "");
    if (USAGE_LABELS[k]) out.add(USAGE_LABELS[k]);
  }
  if (usage && USAGE_CODES[usage]) out.add(USAGE_CODES[usage]);
  return [...out];
}

/** Свидетельство в предложении группы (apps/import-worker/qirim_import/proposals.py). */
interface PropAtt {
  candidate: string; entry: string; ru?: string | null; src?: string; location?: string | null;
  labels?: string[] | null; usage?: string | null;
}
interface Proposal {
  lexemes: Array<{ senses: Array<{ ru: string[]; attestations: PropAtt[] }> }>;
  unmapped?: PropAtt[];
}
interface Payload {
  lexemes?: Array<{ senses: Array<{ attestations?: string[] }> }>;
  senses?: Array<{ attestations?: string[] }>;
}
interface Found { rule: ConflictRule; description: string; detail: Record<string, unknown> }
interface ConflictRow {
  id: string; lexeme_id: string; rule: ConflictRule | null; status: string; resolution: string | null;
  description: string; detail: Record<string, unknown>;
}

/** Решение → вид перевода и помета употребления (варианты ТЗ). */
const TRANSLATION_EFFECT: Record<string, { kind: string; usage: string | null }> = {
  primary: { kind: "primary", usage: null },
  extra: { kind: "extra", usage: null },
  accepted: { kind: "accepted", usage: null },
  archaic: { kind: "accepted", usage: "уст." },
  dialect: { kind: "accepted", usage: "диал." },
};

@Injectable()
export class ConflictsService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  // ------------------------------------------------------------------ поиск (без AI, правило 4)

  /**
   * Найти расхождения слова по четырём правилам; новые — открыть, исчезнувшие открытые — закрыть
   * решением gone (система ничего не выбирала: условия больше нет). Решённые не открываются заново —
   * ключ (правило + предмет) уникален. Вызывается в транзакции решения очереди, правки и разрешения.
   */
  async detect(c: PoolClient, lexemeId: string, actor: Actor) {
    const { rows: decisions } = await c.query<{ payload: Payload; proposal: Proposal; first: boolean }>(
      `SELECT d.payload, g.proposal, d.lexeme_ids[1] = $1 AS first
       FROM src.review_decisions d JOIN src.review_groups g ON g.id = d.group_id
       WHERE $1 = ANY(d.lexeme_ids) AND d.action IN ('create', 'merge') ORDER BY d.decided_at`, [lexemeId]);
    const { rows: senses } = await c.query<{ id: string; sense_order: number; labels_raw: string[] | null }>(
      "SELECT id, sense_order, labels_raw FROM lang.senses WHERE lexeme_id = $1 ORDER BY sense_order", [lexemeId]);
    const { rows: trs } = await c.query<{ id: string; sense_id: string; text: string }>(
      `SELECT t.id, t.sense_id, t.text FROM lang.translations t JOIN lang.senses se ON se.id = t.sense_id
       WHERE se.lexeme_id = $1 ORDER BY se.sense_order, t.text`, [lexemeId]);
    const { rows: atts } = await c.query<{ sense_id: string; entry: string }>(
      `SELECT DISTINCT coalesce(a.sense_id, t.sense_id) AS sense_id, a.source_entry_id AS entry
       FROM lang.attestations a LEFT JOIN lang.translations t ON t.id = a.translation_id
       WHERE a.source_entry_id IS NOT NULL AND coalesce(a.sense_id, t.sense_id) IN (SELECT id FROM lang.senses WHERE lexeme_id = $1)`,
      [lexemeId]);
    const order = new Map(senses.map((s) => [s.id, s.sense_order]));
    const pos = (senseId: string) => senses.findIndex((s) => s.id === senseId) + 1;
    const found = new Map<string, Found>();

    // Тексты источников и сведения о записях — из предложений групп, по которым принято решение.
    const sourceTexts = new Set<string>();
    const entryInfo = new Map<string, PropAtt>();
    for (const d of decisions) {
      const all = [...d.proposal.lexemes.flatMap((l) => l.senses.flatMap((s) => s.attestations)), ...(d.proposal.unmapped ?? [])];
      for (const l of d.proposal.lexemes) for (const s of l.senses) for (const ru of s.ru) sourceTexts.add(normText(ru));
      for (const a of all) {
        if (a.ru) sourceTexts.add(normText(a.ru));
        if (!entryInfo.has(a.entry)) entryInfo.set(a.entry, a);
      }
      // 1. unattached — свидетельство не отнесено редактором ни к одному значению.
      if (!d.first) continue;
      const payload = d.payload;
      const attached = new Set([
        ...(payload.lexemes ?? []).flatMap((l) => l.senses.flatMap((s) => s.attestations ?? [])),
        ...(payload.senses ?? []).flatMap((s) => s.attestations ?? []),
      ]);
      for (const a of all) {
        if (attached.has(a.candidate) || !a.ru) continue;
        found.set(`unattached:${a.candidate}`, {
          rule: "unattached",
          description: `${SRC_SHORT[a.src ?? ""] ?? a.src ?? "?"} «${a.ru}»${a.location ? ` (${a.location})` : ""} не отнесено ни к одному значению`,
          detail: { candidate: a.candidate, entry: a.entry, ru: a.ru, src: a.src ?? null, location: a.location ?? null,
                    labels: a.labels ?? [], usage: a.usage ?? null },
        });
      }
    }

    // 2. duplicate — один перевод в двух и более значениях.
    const byText = new Map<string, { text: string; senses: string[] }>();
    for (const t of trs) {
      const k = normText(t.text);
      const e = byText.get(k) ?? { text: t.text, senses: [] };
      if (!e.senses.includes(t.sense_id)) e.senses.push(t.sense_id);
      byText.set(k, e);
    }
    for (const [k, e] of byText) {
      if (e.senses.length < 2) continue;
      e.senses.sort((a, b) => order.get(a)! - order.get(b)!);
      found.set(`duplicate:${lexemeId}:${k}`, {
        rule: "duplicate",
        description: `«${e.text}» в значениях ${e.senses.map(pos).join(" и ")}`,
        detail: { text: e.text, senses: e.senses },
      });
    }

    // 3. changed — перевода нет ни в одном источнике (только у слов из очереди: им есть с чем сравнить).
    if (decisions.length) {
      for (const t of trs) {
        const k = normText(t.text);
        if (sourceTexts.has(k)) continue;
        found.set(`changed:${t.id}:${k}`, {
          rule: "changed",
          description: `«${t.text}» (значение ${pos(t.sense_id)}) нет ни в одном источнике`,
          detail: { translation_id: t.id, text: t.text, sense_id: t.sense_id },
        });
      }
    }

    // 4. label — источник даёт значению помету употребления, которой у значения нет.
    for (const a of atts) {
      const info = entryInfo.get(a.entry);
      if (!info) continue;
      const sense = senses.find((s) => s.id === a.sense_id)!;
      const have = new Set(usageLabels(sense.labels_raw));
      for (const label of usageLabels(info.labels, info.usage)) {
        if (have.has(label)) continue;
        found.set(`label:${sense.id}:${label}`, {
          rule: "label",
          description: `${SRC_SHORT[info.src ?? ""] ?? info.src ?? "?"} даёт помету «${label}»${info.location ? ` (${info.location})` : ""}, у значения ${pos(sense.id)} её нет`,
          detail: { sense_id: sense.id, label, src: info.src ?? null, location: info.location ?? null, entry: a.entry, ru: info.ru ?? null },
        });
      }
    }

    let opened = 0, closed = 0;
    for (const [key, f] of found) {
      const { rows } = await c.query(
        `INSERT INTO lang.conflicts(lexeme_id, rule, conflict_key, description, detail) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (conflict_key) DO NOTHING RETURNING *`, [lexemeId, f.rule, key, f.description, JSON.stringify(f.detail)]);
      if (rows[0]) {
        opened++;
        await this.revision(c, rows[0].id, null, { status: "open", rule: f.rule, description: f.description }, actor);
      }
    }
    const { rows: open } = await c.query<{ id: string; conflict_key: string }>(
      "SELECT id, conflict_key FROM lang.conflicts WHERE lexeme_id = $1 AND status = 'open' AND rule IS NOT NULL", [lexemeId]);
    for (const o of open.filter((x) => !found.has(x.conflict_key))) {
      await c.query(
        `UPDATE lang.conflicts SET status = 'resolved', resolution = 'gone', resolved_by = NULL, resolved_at = now(),
                resolution_note = 'Условие исчезло после правки слова' WHERE id = $1`, [o.id]);
      await this.revision(c, o.id, { status: "open" }, { status: "resolved", resolution: "gone" }, actor);
      closed++;
    }
    return { opened, closed };
  }

  // ------------------------------------------------------------------ чтение

  async summary() {
    const rows = await this.db.query<{ rule: string; open: number; needs_check: number }>(
      `SELECT coalesce(rule, 'manual') AS rule, count(*)::int AS open,
              count(*) FILTER (WHERE resolution = 'needs_check')::int AS needs_check
       FROM lang.conflicts WHERE status = 'open' GROUP BY 1`);
    return Object.fromEntries(["unattached", "duplicate", "changed", "label", "manual"].map((r) => {
      const row = rows.find((x) => x.rule === r);
      return [r, { open: row?.open ?? 0, needs_check: row?.needs_check ?? 0 }];
    }));
  }

  async list(q: ConflictListQueryInput) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q.status !== "all") add("c.status = ?", q.status);
    if (q.rule) add("c.rule = ?", q.rule);
    if (q.lexeme_id) add("c.lexeme_id = ?", q.lexeme_id);
    params.push(q.limit, q.offset);
    const rows = await this.db.query(
      `SELECT c.id, c.lexeme_id, l.lemma_cyrillic AS lemma, l.review_status AS lexeme_status, c.rule, c.status, c.resolution,
              c.description, c.created_at, c.resolved_at, u.display_name AS resolved_by, count(*) OVER () AS total
       FROM lang.conflicts c JOIN lang.lexemes l ON l.id = c.lexeme_id LEFT JOIN learn.users u ON u.id = c.resolved_by
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY c.status, c.created_at, c.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const total = rows.length ? Number(rows[0].total) : 0;
    return { total, items: rows.map(({ total: _t, ...r }) => r) };
  }

  async get(id: string, actor: Actor) {
    const [c] = await this.db.query<ConflictRow & { [key: string]: unknown }>(
      `SELECT c.id, c.lexeme_id, l.lemma_cyrillic AS lemma, l.review_status AS lexeme_status, c.rule, c.status, c.resolution,
              c.resolution_note, c.description, c.detail, c.created_at, c.resolved_at, u.display_name AS resolved_by
       FROM lang.conflicts c JOIN lang.lexemes l ON l.id = c.lexeme_id LEFT JOIN learn.users u ON u.id = c.resolved_by
       WHERE c.id = $1`, [id]);
    if (!c) throw new NotFoundException("Расхождение не найдено");
    const senses = await this.db.query(
      `SELECT se.id, se.sense_order, se.labels_raw,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'text', t.text, 'kind', t.kind, 'usage_label', t.usage_label)
                        ORDER BY t.kind DESC, t.text) FROM lang.translations t WHERE t.sense_id = se.id), '[]') AS translations
       FROM lang.senses se WHERE se.lexeme_id = $1 ORDER BY se.sense_order`, [c.lexeme_id]);
    const history = await this.db.query(
      `SELECT r.version, r.changed_at, r.old_value, r.new_value, u.display_name AS by
       FROM ops.revisions r LEFT JOIN learn.users u ON u.id = r.actor_id
       WHERE r.entity_table = 'lang.conflicts' AND r.entity_id = $1 ORDER BY r.version`, [id]);
    const entry = typeof c.detail.entry === "string"
      ? (await this.db.query(
          `SELECT e.id, e.headword_raw, e.body_raw, e.location, s.title AS source
           FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
           JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id WHERE e.id = $1`,
          [c.detail.entry]))[0] ?? null
      : null;
    return {
      ...c, senses, history, source_entry: entry,
      options: c.rule ? RULE_OPTIONS[c.rule] : [],
      can_resolve: REVIEW_DECIDE.includes(actor.role) && c.status === "open" && !!c.rule,
    };
  }

  // ------------------------------------------------------------------ решение

  /**
   * Решение человека по расхождению (ТЗ, раздел 6). Меняет только слово — исходники не трогаются;
   * «требует проверки» оставляет расхождение открытым с комментарием. Если решение меняет данные
   * проверенного или утверждённого слова: редактор возвращает его проверяющему, проверяющий —
   * утверждённое в «проверено» (утвердит заново владелец), владелец — статус не меняет.
   */
  async resolve(id: string, input: ResolveInput, actor: Actor) {
    if (!REVIEW_DECIDE.includes(actor.role)) throw new ForbiddenException("Решает редактор, проверяющий или владелец");
    return this.db.tx(actor.id, async (c) => {
      const { rows: [cf] } = await c.query<ConflictRow>(
        "SELECT id, lexeme_id, rule, status, resolution, description, detail FROM lang.conflicts WHERE id = $1 FOR UPDATE", [id]);
      if (!cf) throw new NotFoundException("Расхождение не найдено");
      if (cf.status !== "open") throw new ConflictException("Расхождение уже решено");
      if (!cf.rule) throw new ConflictException("Это расхождение заведено вручную — его правило неизвестно");
      if (!RULE_OPTIONS[cf.rule].includes(input.resolution)) throw new BadRequestException("Такое решение к этому расхождению не подходит");
      const { rows: [lx] } = await c.query<{ review_status: string }>(
        "SELECT review_status FROM lang.lexemes WHERE id = $1 FOR UPDATE", [cf.lexeme_id]);
      const note = input.note?.trim() || null;

      if (input.resolution === "needs_check") {
        if (!note) throw new BadRequestException("Напишите, что именно нужно проверить");
        await c.query("UPDATE lang.conflicts SET resolution = 'needs_check', resolution_note = $2 WHERE id = $1", [id, note]);
        await this.revision(c, id, { resolution: cf.resolution }, { resolution: "needs_check", note }, actor);
        await this.audit(c, actor, cf, input.resolution, false);
        return { status: "open", resolution: "needs_check", lexeme_status: lx.review_status };
      }

      const changed = await this.apply(c, cf, input, lx.review_status, actor);
      if (changed) await this.settle(c, cf.lexeme_id, lx.review_status, actor);
      await c.query(
        `UPDATE lang.conflicts SET status = 'resolved', resolution = $2, resolution_note = $3, resolved_by = $4, resolved_at = now()
         WHERE id = $1`, [id, input.resolution, note, actor.id]);
      await this.revision(c, id, { status: "open", resolution: cf.resolution }, { status: "resolved", resolution: input.resolution, note }, actor);
      await this.audit(c, actor, cf, input.resolution, changed);
      await this.detect(c, cf.lexeme_id, actor);
      const { rows: [now] } = await c.query<{ review_status: string }>("SELECT review_status FROM lang.lexemes WHERE id = $1", [cf.lexeme_id]);
      return { status: "resolved", resolution: input.resolution, lexeme_status: now.review_status, changed };
    });
  }

  /** Изменение слова по решению; true — данные изменились. */
  private async apply(c: PoolClient, cf: ConflictRow, input: ResolveInput, lexemeStatus: string, actor: Actor) {
    const d = cf.detail;
    const r = input.resolution;
    const rowStatus = this.newRowStatus(lexemeStatus, actor);
    if (["rejected", "keep_both", "keep_label"].includes(r)) return false;

    if (cf.rule === "unattached") {
      if (!input.sense_id) throw new BadRequestException("Выберите значение, к которому отнести перевод");
      await this.ownSense(c, cf.lexeme_id, input.sense_id);
      const effect = TRANSLATION_EFFECT[r];
      const text = String(d.ru);
      const { rows: [same] } = await c.query<{ id: string; kind: string; usage_label: string | null }>(
        "SELECT id, kind, usage_label FROM lang.translations WHERE sense_id = $1 AND lower(text) = lower($2)", [input.sense_id, text]);
      let trId: string;
      if (same) {
        trId = same.id;
        await this.setKind(c, same, effect, input.sense_id, actor);
      } else {
        if (effect.kind === "primary") await this.demotePrimary(c, input.sense_id, actor);
        const { rows: [t] } = await c.query(
          `INSERT INTO lang.translations(sense_id, language, text, kind, usage_label, review_status)
           VALUES ($1, 'ru', $2, $3, $4, $5) RETURNING *`, [input.sense_id, text, effect.kind, effect.usage, rowStatus]);
        trId = t.id;
        await this.dataRevision(c, "lang.translations", t.id, null, t, actor);
      }
      await c.query(
        `INSERT INTO lang.attestations(source_id, source_entry_id, translation_id, attestation_kind, edition_role)
         SELECT f.source_id, e.id, $2, 'direct', f.edition_role
         FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
         JOIN src.source_files f ON f.id = b.source_file_id WHERE e.id = $1`, [d.entry, trId]);
      return true;
    }

    if (cf.rule === "changed") {
      const { rows: [t] } = await c.query<{ id: string; sense_id: string; kind: string; usage_label: string | null }>(
        `SELECT t.id, t.sense_id, t.kind, t.usage_label FROM lang.translations t JOIN lang.senses se ON se.id = t.sense_id
         WHERE t.id = $1 AND se.lexeme_id = $2 FOR UPDATE OF t`, [d.translation_id, cf.lexeme_id]);
      if (!t) throw new ConflictException("Этого перевода уже нет — обновите страницу");
      return this.setKind(c, t, TRANSLATION_EFFECT[r], t.sense_id, actor);
    }

    if (cf.rule === "duplicate") {
      const keep = input.sense_id;
      const senses = d.senses as string[];
      if (!keep || !senses.includes(keep)) throw new BadRequestException("Выберите значение, в котором оставить перевод");
      const { rows: drop } = await c.query<{ id: string; sense_id: string; text: string; kind: string }>(
        `SELECT id, sense_id, text, kind FROM lang.translations WHERE sense_id = ANY($1::uuid[]) AND sense_id <> $2 FOR UPDATE`,
        [senses, keep]);
      let changed = false;
      for (const t of drop.filter((x) => normText(x.text) === normText(String(d.text)))) {
        const { rows: [left] } = await c.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM lang.translations WHERE sense_id = $1 AND id <> $2", [t.sense_id, t.id]);
        if (!left.n) throw new ConflictException("В другом значении это единственный перевод — объедините значения правкой слова");
        await c.query("UPDATE lang.attestations SET translation_id = NULL, sense_id = $2 WHERE translation_id = $1", [t.id, t.sense_id]);
        await c.query("DELETE FROM lang.translations WHERE id = $1", [t.id]);
        await this.dataRevision(c, "lang.translations", t.id, t, null, actor);
        changed = true;
      }
      return changed;
    }

    // label: add_label — помета источника переходит к значению.
    const { rows: [s] } = await c.query<{ id: string; labels_raw: string[] | null }>(
      "SELECT id, labels_raw FROM lang.senses WHERE id = $1 AND lexeme_id = $2 FOR UPDATE", [d.sense_id, cf.lexeme_id]);
    if (!s) throw new ConflictException("Этого значения уже нет — обновите страницу");
    const labels = [...(s.labels_raw ?? []), String(d.label)];
    await c.query("UPDATE lang.senses SET labels_raw = $2 WHERE id = $1", [s.id, labels]);
    await this.dataRevision(c, "lang.senses", s.id, { labels_raw: s.labels_raw }, { labels_raw: labels }, actor);
    return true;
  }

  private async setKind(c: PoolClient, t: { id: string; kind: string; usage_label: string | null },
                        effect: { kind: string; usage: string | null }, senseId: string, actor: Actor) {
    // «Устаревший»/«диалектный» ставят помету; «основной»/«дополнительный»/«допустимый» её не трогают.
    const usage = effect.usage ?? t.usage_label;
    if (t.kind === effect.kind && t.usage_label === usage) return false;
    if (effect.kind === "primary" && t.kind !== "primary") await this.demotePrimary(c, senseId, actor);
    await c.query("UPDATE lang.translations SET kind = $2, usage_label = $3 WHERE id = $1", [t.id, effect.kind, usage]);
    await this.dataRevision(c, "lang.translations", t.id, { kind: t.kind, usage_label: t.usage_label }, { kind: effect.kind, usage_label: usage }, actor);
    return true;
  }

  /** Основной перевод у значения один: прежний основной становится допустимым. */
  private async demotePrimary(c: PoolClient, senseId: string, actor: Actor) {
    const { rows } = await c.query<{ id: string }>(
      "UPDATE lang.translations SET kind = 'accepted' WHERE sense_id = $1 AND kind = 'primary' RETURNING id", [senseId]);
    for (const r of rows) await this.dataRevision(c, "lang.translations", r.id, { kind: "primary" }, { kind: "accepted" }, actor);
  }

  private async ownSense(c: PoolClient, lexemeId: string, senseId: string) {
    const { rowCount } = await c.query("SELECT 1 FROM lang.senses WHERE id = $1 AND lexeme_id = $2", [senseId, lexemeId]);
    if (!rowCount) throw new BadRequestException("Значение не из этого слова");
  }

  /** Статус новой строки: тот, в котором слово окажется после решения (settle). */
  private newRowStatus(lexemeStatus: string, actor: Actor) {
    if (!["verified", "approved"].includes(lexemeStatus) || actor.role === "editor") return "imported";
    if (lexemeStatus === "approved" && actor.role !== "owner") return "verified";
    return lexemeStatus;
  }

  private async settle(c: PoolClient, lexemeId: string, lexemeStatus: string, actor: Actor) {
    if (!["verified", "approved"].includes(lexemeStatus)) return;
    if (actor.role === "editor") await moveLexemeStatus(c, lexemeId, ["verified", "approved"], "imported", actor);
    else if (actor.role === "reviewer" && lexemeStatus === "approved") await moveLexemeStatus(c, lexemeId, ["approved"], "verified", actor);
  }

  private async audit(c: PoolClient, actor: Actor, cf: ConflictRow, resolution: string, changed: boolean) {
    await c.query(
      `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, 'conflict.resolve', 'lang.conflicts', $2, $3)`,
      [actor.id, cf.id, JSON.stringify({ lexeme_id: cf.lexeme_id, rule: cf.rule, resolution, changed })]);
  }

  private async revision(c: PoolClient, id: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await this.dataRevision(c, "lang.conflicts", id, oldValue, newValue, actor);
  }

  private async dataRevision(c: PoolClient, table: string, id: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       SELECT $1, $2, coalesce(max(version), 0) + 1, 'human', $3, $4, $5 FROM ops.revisions WHERE entity_table = $1 AND entity_id = $2`,
      [table, id, actor.id, oldValue == null ? null : JSON.stringify(oldValue), newValue == null ? null : JSON.stringify(newValue)]);
  }
}
