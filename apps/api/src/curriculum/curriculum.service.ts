import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { CourseService } from "../course/course.service";
import { DbService } from "../db/db.service";
import { ExercisesService } from "../exercises/exercises.service";
import { LessonsService } from "../lessons/lessons.service";
import { TIERS } from "./curriculum.schemas";
import type { z } from "zod";
import type { AddIn, CandidatesQuery, PatchIn, WordsQuery } from "./curriculum.schemas";

/** Слово в словаре для строки плана: сохранённое или найденное по тексту леммы (самый ранний омоним). */
const LEXEME = `coalesce(p.lexeme_id, (SELECT l2.id FROM lang.lexemes l2 WHERE lower(l2.lemma_cyrillic) = p.lemma AND l2.language = 'kt'
                                     ORDER BY l2.homonym_index NULLS FIRST LIMIT 1))`;

/**
 * Программа курса (20-curriculum-plan.md; решения владельца 2026-10-18): слова по ступеням 100 / 300 / 600 /
 * 1000 / 2000 / 5000 с частотностью по всей базе владельца. Предлагают и правят — владелец, редактор, автор;
 * утверждает только владелец (и барьер 0026 в базе). У каждого слова — его статус в словаре: слово ступени,
 * которого ещё нет в словаре или оно не утверждено, — приоритет для очереди редактора.
 */
@Injectable()
export class CurriculumService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(CourseService) private readonly course: CourseService,
    @Inject(LessonsService) private readonly lessons: LessonsService,
    @Inject(ExercisesService) private readonly exercises: ExercisesService,
  ) {}

  async summary() {
    const rows = await this.db.query<{ tier: number; total: number; approved: number; removed: number; dict_none: number; dict_imported: number; dict_verified: number; dict_approved: number }>(
      `SELECT p.tier,
              count(*) FILTER (WHERE p.status <> 'removed')::int AS total,
              count(*) FILTER (WHERE p.status = 'approved')::int AS approved,
              count(*) FILTER (WHERE p.status = 'removed')::int AS removed,
              count(*) FILTER (WHERE p.status <> 'removed' AND l.id IS NULL)::int AS dict_none,
              count(*) FILTER (WHERE p.status <> 'removed' AND l.review_status IN ('imported', 'needs_review'))::int AS dict_imported,
              count(*) FILTER (WHERE p.status <> 'removed' AND l.review_status = 'verified')::int AS dict_verified,
              count(*) FILTER (WHERE p.status <> 'removed' AND l.review_status = 'approved')::int AS dict_approved
       FROM content.vocab_plan p LEFT JOIN lang.lexemes l ON l.id = ${LEXEME}
       GROUP BY p.tier ORDER BY p.tier`);
    const [{ computed_at }] = await this.db.query<{ computed_at: string | null }>("SELECT max(computed_at) AS computed_at FROM lang.word_frequency");
    let prev = 0;
    return {
      frequency_computed_at: computed_at,
      tiers: TIERS.map((t) => {
        const r = rows.find((x) => x.tier === t.tier);
        const target = t.total - prev;
        prev = t.total;
        return { ...t, target, total: r?.total ?? 0, approved: r?.approved ?? 0, removed: r?.removed ?? 0,
          dictionary: { none: r?.dict_none ?? 0, imported: r?.dict_imported ?? 0, verified: r?.dict_verified ?? 0, approved: r?.dict_approved ?? 0 } };
      }),
    };
  }

  async words(q: z.output<typeof WordsQuery>) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace("?", `$${params.length}`)); };
    if (q.tier) add("p.tier = ?", q.tier);
    if (q.status !== "all") add("p.status = ?", q.status);
    if (q.q) add("p.lemma LIKE ? || '%'", q.q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`));
    if (q.dict === "none") where.push("l.id IS NULL");
    else if (q.dict === "imported") where.push("l.review_status IN ('imported', 'needs_review')");
    else if (q.dict !== "any") add("l.review_status = ?", q.dict);
    params.push(q.limit, q.offset);
    const rows = await this.db.query(
      `SELECT p.id, p.tier, p.lemma, p.topic, p.status, p.origin, p.note, p.position, p.sense_id, p.decided_at,
              u.display_name AS decided_by,
              f.rank, f.sources, f.text_occurrences, f.forms,
              l.id AS lexeme_id, l.homonym_index, l.review_status AS lexeme_status, (p.lexeme_id IS NULL AND l.id IS NOT NULL) AS lexeme_suggested,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'order', s.sense_order, 'status', s.review_status,
                          'ru', (SELECT string_agg(t.text, ', ' ORDER BY t.kind DESC, t.text) FROM lang.translations t
                                 WHERE t.sense_id = s.id AND t.kind IN ('primary', 'accepted')))
                        ORDER BY s.sense_order) FROM lang.senses s WHERE s.lexeme_id = l.id), '[]') AS senses,
              count(*) OVER () AS total_rows
       FROM content.vocab_plan p
       LEFT JOIN lang.word_frequency f ON f.lemma = p.lemma
       LEFT JOIN lang.lexemes l ON l.id = ${LEXEME}
       LEFT JOIN learn.users u ON u.id = p.decided_by
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY p.tier, p.position, p.lemma
       LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const total = rows.length ? Number((rows[0] as { total_rows: string }).total_rows) : 0;
    return { total, items: rows.map(({ total_rows: _t, ...r }) => r) };
  }

  /** Частые слова, которых ещё нет в плане, — чтобы добавить. */
  async candidates(q: z.output<typeof CandidatesQuery>) {
    const params: unknown[] = [];
    let filter = "";
    if (q.q) { params.push(q.q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)); filter = `AND f.lemma LIKE $1 || '%'`; }
    params.push(q.limit, q.offset);
    return this.db.query(
      `SELECT f.lemma, f.rank, f.sources, f.text_occurrences, f.forms, l.id AS lexeme_id, l.review_status AS lexeme_status
       FROM lang.word_frequency f
       LEFT JOIN LATERAL (SELECT id, review_status FROM lang.lexemes WHERE lower(lemma_cyrillic) = f.lemma AND language = 'kt'
                          ORDER BY homonym_index NULLS FIRST LIMIT 1) l ON true
       WHERE NOT EXISTS (SELECT 1 FROM content.vocab_plan p WHERE p.lemma = f.lemma) ${filter}
       ORDER BY f.rank LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  }

  async add(input: z.output<typeof AddIn>, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [pos] } = await c.query<{ rank: number | null }>("SELECT rank FROM lang.word_frequency WHERE lemma = $1", [input.lemma]);
      const { rows } = await c.query(
        `INSERT INTO content.vocab_plan(tier, lemma, topic, origin, position, created_by, lexeme_id, sense_id)
         SELECT $1, $2, $3, 'manual', $4, $5, l.id,
                (SELECT s.id FROM lang.senses s WHERE s.lexeme_id = l.id ORDER BY (s.review_status = 'approved') DESC, s.sense_order LIMIT 1)
         FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT id FROM lang.lexemes WHERE lower(lemma_cyrillic) = $2 AND language = 'kt'
                                               ORDER BY homonym_index NULLS FIRST LIMIT 1) l ON true
         ON CONFLICT (lemma) DO NOTHING RETURNING id, tier`,
        [input.tier, input.lemma, input.topic, pos?.rank ?? 100000, actor.id]);
      if (!rows[0]) {
        const { rows: [ex] } = await c.query<{ tier: number; status: string }>("SELECT tier, status FROM content.vocab_plan WHERE lemma = $1", [input.lemma]);
        throw new ConflictException(`Слово уже в плане: ступень ${ex.tier}${ex.status === "removed" ? " (убрано — верните его там)" : ""}`);
      }
      await this.audit(c, actor, "curriculum.add", rows[0].id, { lemma: input.lemma, tier: input.tier });
      return rows[0];
    });
  }

  async patch(id: string, input: z.output<typeof PatchIn>, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [p] } = await c.query<{ lemma: string; status: string; lexeme_id: string | null }>(
        "SELECT lemma, status, lexeme_id FROM content.vocab_plan WHERE id = $1 FOR UPDATE", [id]);
      if (!p) throw new NotFoundException("Слова нет в плане");
      // У утверждённого слова ступень, значение и статус меняет только владелец (и барьер 0028);
      // тему и заметку — все, кто правит план.
      const sensitive = input.tier !== undefined || input.sense_id !== undefined || input.status !== undefined;
      if (p.status === "approved" && sensitive && actor.role !== "owner") {
        throw new ForbiddenException("Утверждённое слово программы меняет только владелец");
      }
      const sets: string[] = [];
      const params: unknown[] = [id];
      const set = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };
      if (input.tier !== undefined) set("tier", input.tier);
      if (input.topic !== undefined) set("topic", input.topic);
      if (input.note !== undefined) set("note", input.note ?? null);
      if (input.status !== undefined) set("status", input.status);
      if (input.sense_id !== undefined) {
        if (input.sense_id) {
          // Значение — только у слова этой леммы; выбор значения закрепляет и слово.
          const { rows: [s] } = await c.query<{ lexeme_id: string }>(
            `SELECT s.lexeme_id FROM lang.senses s JOIN lang.lexemes l ON l.id = s.lexeme_id
             WHERE s.id = $1 AND lower(l.lemma_cyrillic) = $2`, [input.sense_id, p.lemma]);
          if (!s) throw new BadRequestException("Это значение не относится к слову плана");
          set("lexeme_id", s.lexeme_id);
        }
        set("sense_id", input.sense_id);
      }
      await c.query(`UPDATE content.vocab_plan SET ${sets.join(", ")} WHERE id = $1`, params);
      await this.audit(c, actor, "curriculum.edit", id, { lemma: p.lemma, ...input });
      const { rows: [now] } = await c.query("SELECT id, tier, status, topic, sense_id, lexeme_id FROM content.vocab_plan WHERE id = $1", [id]);
      return now;
    });
  }

  /** Утверждение списка — владелец (решение 2026-10-18). Убранные не утверждаются. */
  async approve(ids: string[], actor: Actor) {
    if (actor.role !== "owner") throw new ForbiddenException("Список ступени утверждает только владелец");
    return this.db.tx(actor.id, async (c) => {
      const { rows } = await c.query<{ id: string; lemma: string; tier: number }>(
        `UPDATE content.vocab_plan p SET status = 'approved', decided_by = $2, decided_at = now(),
                lexeme_id = coalesce(p.lexeme_id, (SELECT l.id FROM lang.lexemes l WHERE lower(l.lemma_cyrillic) = p.lemma AND l.language = 'kt'
                                                   ORDER BY l.homonym_index NULLS FIRST LIMIT 1))
         WHERE p.id = ANY($1::uuid[]) AND p.status = 'proposed' RETURNING p.id, p.lemma, p.tier`, [ids, actor.id]);
      await this.audit(c, actor, "curriculum.approve", null, { count: rows.length, lemmas: rows.slice(0, 50).map((r) => r.lemma) });
      return { approved: rows.length, skipped: ids.length - rows.length };
    });
  }

  /**
   * Заготовки уроков из утверждённого списка ступени (20-curriculum-plan.md, шаг 4). Берутся слова плана,
   * утверждённые владельцем, у которых в словаре утверждено и слово, и значение (в урок — только утверждённое,
   * этап 4), и которых ещё нет ни в одном уроке. По теме плана — урок на 6–8 слов; без темы — по частотности.
   * Урок — обычный черновик: карточки слов и упражнения из них (как «Упражнения из слов урока»); дальше автор
   * правит, проверяющий проверяет. Ступени первого выпуска: 1 → A0, 2–3 → A1 (других уровней в курсе пока нет).
   */
  async lessonDrafts(tier: number, actor: Actor, size = 8) {
    const levelCode = tier === 1 ? "A0" : tier <= 3 ? "A1" : null;
    if (!levelCode) throw new BadRequestException("Заготовки — для ступеней первого выпуска (1–3): уровня для ступени в курсе пока нет");
    const words = await this.db.query<{ lemma: string; topic: string | null; lexeme_id: string; sense_id: string }>(
      `SELECT p.lemma, p.topic, l.id AS lexeme_id, s.id AS sense_id
       FROM content.vocab_plan p
       JOIN lang.lexemes l ON l.id = ${LEXEME} AND l.review_status = 'approved'
       JOIN LATERAL (SELECT s.id FROM lang.senses s WHERE s.lexeme_id = l.id AND s.review_status = 'approved'
                       -- значение-отсылка («см. X», «отриц. от X») без перевода в урок не годится: упражнения проверяют перевод
                       AND EXISTS (SELECT 1 FROM lang.translations t WHERE t.sense_id = s.id AND t.language = 'ru'
                                   AND t.review_status = 'approved' AND t.kind IN ('primary', 'accepted'))
                     ORDER BY (s.id = p.sense_id) DESC, s.sense_order LIMIT 1) s ON true
       WHERE p.tier = $1 AND p.status = 'approved'
         AND NOT EXISTS (SELECT 1 FROM content.lesson_blocks b WHERE b.block_type = 'word_card' AND b.props->>'lexeme_id' = l.id::text)
       ORDER BY p.topic NULLS LAST, p.position, p.lemma`, [tier]);
    const [{ waiting }] = await this.db.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM content.vocab_plan p LEFT JOIN lang.lexemes l ON l.id = ${LEXEME}
       WHERE p.tier = $1 AND p.status = 'approved' AND (l.id IS NULL OR l.review_status <> 'approved')`, [tier]);
    if (!words.length) return { lessons: 0, words: 0, waiting };
    const [level] = await this.db.query<{ id: string }>("SELECT id FROM content.levels WHERE code = $1 ORDER BY \"order\" LIMIT 1", [levelCode]);
    if (!level) throw new NotFoundException(`Уровня ${levelCode} нет в курсе`);
    const sectionTitle = `Ступень ${tier}`;
    const [section] = await this.db.query<{ id: string }>("SELECT id FROM content.sections WHERE level_id = $1 AND title = $2 LIMIT 1", [level.id, sectionTitle]);
    const sectionId = section?.id ?? (await this.course.createSection(level.id, sectionTitle, actor)).id;
    const topics = new Map((await this.db.query<{ id: string; title: string }>("SELECT id, title FROM content.topics WHERE section_id = $1", [sectionId]))
      .map((t) => [t.title, t.id]));
    const groups = new Map<string, typeof words>();
    for (const w of words) {
      const g = w.topic ?? `Слова ступени ${tier}`;
      groups.set(g, [...(groups.get(g) ?? []), w]);
    }
    let lessons = 0;
    for (const [topicTitle, list] of groups) {
      const topicId = topics.get(topicTitle) ?? (await this.course.createTopic(sectionId, topicTitle, null, actor)).id;
      topics.set(topicTitle, topicId);
      for (let i = 0; i < list.length; i += size) {
        const part = list.slice(i, i + size);
        const n = Math.floor(i / size) + 1;
        const title = list.length > size ? `${topicTitle} (${n})` : topicTitle;
        const lesson = await this.course.createLesson(topicId, title, `Могу узнать и назвать: ${part.map((w) => w.lemma).join(", ")}`, actor);
        await this.wordLesson(lesson.id, part, actor);
        lessons++;
      }
    }
    return { lessons, words: words.length, waiting };
  }

  /**
   * Урок слов — в одном порядке, как в самоучителе С. М. Усеинова (решение владельца 2026-10-19):
   * 1) слова урока списком — прочитать; 2) каждое слово карточкой; 3) заучивание с записью — «напишите
   * по-крымскотатарски» на каждое слово; 4) соединить слово и перевод. Фразы со словами (5) добавляются
   * следующим блоком — из статей словаря (tools/lessons/kru-phrases.js) или из книги.
   */
  async wordLesson(lessonId: string, words: { lexeme_id: string; sense_id: string }[], actor: Actor) {
    const rows = await this.db.query<{ lexeme_id: string; lemma: string; ru: string | null }>(
      `SELECT l.id AS lexeme_id, l.lemma_cyrillic AS lemma,
              (SELECT string_agg(t.text, ', ' ORDER BY (t.kind = 'primary') DESC, t.text) FROM (
                 SELECT t.text, t.kind FROM lang.translations t WHERE t.sense_id = w.sense_id AND t.language = 'ru'
                   AND t.review_status = 'approved' AND t.kind IN ('primary', 'accepted')
                 ORDER BY (t.kind = 'primary') DESC LIMIT 3) t) AS ru
       FROM jsonb_to_recordset($1::jsonb) AS w(lexeme_id uuid, sense_id uuid) JOIN lang.lexemes l ON l.id = w.lexeme_id`,
      [JSON.stringify(words)]);
    const byId = new Map(rows.map((r) => [r.lexeme_id, r]));
    await this.lessons.addBlock(lessonId, "table", {
      columns: ["Слово", "Перевод"],
      rows: words.map((w) => [byId.get(w.lexeme_id)?.lemma ?? "", byId.get(w.lexeme_id)?.ru ?? ""]),
    }, undefined, actor);
    for (const w of words) await this.lessons.addBlock(lessonId, "word_card", { lexeme_id: w.lexeme_id, sense_id: w.sense_id }, undefined, actor);
    for (const w of words) {
      await this.exercises.create(lessonId, "type_answer", { direction: "ru_to_kt", word: { lexeme_id: w.lexeme_id, sense_id: w.sense_id }, answers: [] },
        "Напишите по-крымскотатарски", undefined, actor);
    }
    for (let i = 0; i < words.length; i += 8) {
      const pairs = words.slice(i, i + 8);
      if (pairs.length < 3) break;
      await this.exercises.create(lessonId, "match", { pairs: pairs.map((w) => ({ lexeme_id: w.lexeme_id, sense_id: w.sense_id })) },
        "Соедините слово и перевод", undefined, actor);
    }
  }

  private async audit(c: PoolClient, actor: Actor, action: string, id: string | null, detail: unknown) {
    await c.query(
      `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, $2, 'content.vocab_plan', $3, $4)`,
      [actor.id, action, id, JSON.stringify(detail)]);
  }
}
