import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { ExerciseRow, ExerciseViews } from "../exercises/exercise-views.service";
import { mediaProblems, MediaRow } from "../media/media.service";
import { BlockType, EMPTY_PROPS, hasKtText, parseProps, SCHEMA_VERSION } from "./blocks";

const WRITE = ["owner", "editor", "author"];
const REVIEW = ["owner", "reviewer"];
/** Что не пускает на проверку (неутверждённое слово не мешает проверке — только релизу). */
const BLOCKS_SUBMIT = ["incomplete", "broken", "empty"];
const MEDIA_TYPES: BlockType[] = ["image", "video", "audio"];
const STATUS_RU: Record<string, string> = { draft: "черновик", in_review: "на проверке", reviewed: "проверено" };

interface BlockRow { id: string; lesson_id: string; block_type: BlockType; order: number; props: Record<string, unknown>; exercise_id?: string | null }

/**
 * Конструктор урока (этап 4, шаг 2; раздел 17 ТЗ): блоки урока — добавить, заполнить, удалить,
 * переставить. Каждая правка — в ops.revisions (раздел 32). Любая правка блоков проверенного или
 * отправленного на проверку урока возвращает его в черновик (план, шаг 4).
 */
@Injectable()
export class LessonsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ExerciseViews) private readonly exerciseViews: ExerciseViews,
  ) {}

  async get(id: string, actor?: Actor) {
    const [lesson] = await this.db.query<{ status: string; title: string; [key: string]: unknown }>(
      `SELECT ls.id, ls.title, ls.goal, ls.status, ls.is_hidden, ls.updated_at, ls.topic_id,
              t.title AS topic, s.title AS section, l.code AS level,
              cu.display_name AS created_by, uu.display_name AS updated_by
       FROM content.lessons ls JOIN content.topics t ON t.id = ls.topic_id
       JOIN content.sections s ON s.id = t.section_id JOIN content.levels l ON l.id = s.level_id
       LEFT JOIN learn.users cu ON cu.id = ls.created_by LEFT JOIN learn.users uu ON uu.id = ls.updated_by
       WHERE ls.id = $1`, [id]);
    if (!lesson) throw new NotFoundException("Урок не найден");
    const blocks = await this.db.query<BlockRow & { schema_version: number; updated_at: string }>(
      `SELECT id, block_type, "order", schema_version, props, exercise_id, updated_at FROM content.lesson_blocks
       WHERE lesson_id = $1 ORDER BY "order", id`, [id]);
    const lexemeIds = [...new Set(blocks.filter((b) => b.block_type === "word_card" && b.props?.lexeme_id)
      .map((b) => String(b.props.lexeme_id)))];
    const words = lexemeIds.length ? await this.words(lexemeIds) : [];
    const topicIds = [...new Set(blocks.filter((b) => b.block_type === "rule" && b.props?.grammar_topic_id)
      .map((b) => String(b.props.grammar_topic_id)))];
    const grammar = topicIds.length
      ? await this.db.query("SELECT id, title FROM content.grammar_topics WHERE id = ANY($1::uuid[])", [topicIds]) : [];
    const mediaIds = [...new Set(blocks.filter((b) => MEDIA_TYPES.includes(b.block_type) && b.props?.media_id).map((b) => String(b.props.media_id)))];
    const media = mediaIds.length ? (await this.db.query<MediaRow>(
      `SELECT id, kind, origin, external_url, caption_ru, author, source_page, license, generator, mime FROM content.media
       WHERE id = ANY($1::uuid[])`, [mediaIds])).map((m) => ({ ...m, problems: mediaProblems(m) })) : [];
    const withProblems = blocks.map((b) => {
      const r = parseProps(b.block_type, b.props);
      return { ...b, problems: r.ok ? [] : [...new Set(r.errors)], has_kt: hasKtText(b.block_type) };
    });
    const exercises = await this.exerciseViews.views(await this.db.query<ExerciseRow>(
      `SELECT id, lesson_id, exercise_type, title, config, schema_version, updated_at FROM content.exercises
       WHERE lesson_id = $1 ORDER BY created_at, id`, [id]));
    const checks = this.checks(withProblems, words);
    // Упражнения (этап 5): незаполненное — не пускает на проверку; данные словаря (слово не утверждено,
    // нет перевода) — только релиз, как у карточки слова.
    withProblems.forEach((b, i) => {
      if (b.block_type !== "exercise") return;
      const e = exercises.find((x) => x.id === b.exercise_id);
      if (!e) { checks.push({ kind: "incomplete", block_id: b.id, text: `Блок ${i + 1}: упражнение не выбрано` }); return; }
      const bad = parseConfigErrors(e);
      if (bad) checks.push({ kind: "incomplete", block_id: b.id, text: `Блок ${i + 1}, упражнение: ${bad}` });
      else if (e.problems.length) checks.push({ kind: "exercise", block_id: b.id, text: `Упражнение в блоке ${i + 1}: ${e.problems[0]} — урок не войдёт в релиз` });
    });
    for (const m of media) {
      if (m.problems.length) checks.push({ kind: "media", text: `Файл «${m.caption_ru || "без подписи"}»: ${m.problems.join(", ")} — урок не войдёт в релиз` });
    }
    const reviews = await this.db.query(
      `SELECT r.id, r.action, r.note, r.created_at, u.display_name AS by FROM content.lesson_reviews r
       JOIN learn.users u ON u.id = r.actor_id WHERE r.lesson_id = $1 ORDER BY r.created_at`, [id]);
    const editors = (await this.db.query<{ id: string }>("SELECT content.lesson_editors($1) AS id", [id])).map((r) => r.id);
    const blocking = checks.filter((c) => BLOCKS_SUBMIT.includes(c.kind));
    const can = actor ? {
      submit: WRITE.includes(actor.role) && lesson.status !== "reviewed" && blocking.length === 0,
      approve: REVIEW.includes(actor.role) && lesson.status === "in_review" && !editors.includes(actor.id),
      return: REVIEW.includes(actor.role) && ["in_review", "reviewed"].includes(lesson.status),
      own_edit: editors.includes(actor.id),
    } : undefined;
    return { ...lesson, blocks: withProblems, words, grammar, media, exercises, checks, reviews, can };
  }

  // ------------------------------------------------------------------ проверка урока (шаг 4)

  /**
   * Урок готов — автор, редактор, владелец; незаполненные блоки и битые ссылки не пускают. Без отдельного
   * проверяющего (решение владельца 2026-10-19): готовый урок сразу «проверено» и входит в следующий релиз.
   */
  async submit(id: string, note: string | null, actor: Actor) {
    if (!WRITE.includes(actor.role)) throw new ForbiddenException("Отмечает урок готовым автор, редактор или владелец");
    const l = await this.get(id);
    if (l.status === "reviewed") throw new ConflictException("Урок уже готов");
    const blocking = l.checks.filter((c) => BLOCKS_SUBMIT.includes(c.kind));
    if (blocking.length) throw new ConflictException(blocking[0].text);
    return this.setStatus(id, ["draft", "in_review"], "reviewed", "submit", note, actor);
  }

  /** «Проверено» — проверяющий или владелец, не правивший урок (четыре глаза; барьер 0017). */
  async approve(id: string, note: string | null, actor: Actor) {
    if (!REVIEW.includes(actor.role)) throw new ForbiddenException("Урок проверяет проверяющий или владелец");
    const editors = (await this.db.query<{ id: string }>("SELECT content.lesson_editors($1) AS id", [id])).map((r) => r.id);
    if (editors.includes(actor.id)) throw new ForbiddenException("Этот урок составляли вы — проверить его должен другой человек");
    return this.setStatus(id, "in_review", "reviewed", "approve", note, actor);
  }

  /** Вернуть автору — с комментарием; проверенный урок тоже можно вернуть. */
  async sendBack(id: string, note: string, actor: Actor) {
    if (!REVIEW.includes(actor.role)) throw new ForbiddenException("Возвращает проверяющий или владелец");
    return this.setStatus(id, ["in_review", "reviewed"], "draft", "return", note, actor);
  }

  private async setStatus(id: string, from: string | string[], to: string, action: string, note: string | null, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [l] } = await c.query<{ status: string; title: string }>(
        "SELECT status, title FROM content.lessons WHERE id = $1 FOR UPDATE", [id]);
      if (!l) throw new NotFoundException("Урок не найден");
      const allowed = Array.isArray(from) ? from : [from];
      if (!allowed.includes(l.status)) throw new ConflictException(`Урок «${l.title}» сейчас в статусе «${STATUS_RU[l.status] ?? l.status}»`);
      await c.query("UPDATE content.lessons SET status = $2 WHERE id = $1", [id, to]);
      await this.revision(c, "content.lessons", id, { status: l.status }, { status: to }, actor);
      await c.query("INSERT INTO content.lesson_reviews(lesson_id, action, note, actor_id) VALUES ($1, $2, $3, $4)",
        [id, action, note, actor.id]);
      await c.query(
        `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, $2, 'content.lessons', $3, $4)`,
        [actor.id, `lesson.${action}`, id, JSON.stringify({ title: l.title, from: l.status, to })]);
      return { status: to };
    });
  }

  /** Что мешает отдать урок на проверку и в релиз — список для автора (шаг 4 запретит по нему). */
  private checks(blocks: Array<BlockRow & { problems: string[] }>, words: Array<{ id: string; lemma: string; review_status: string }>) {
    const out: Array<{ kind: string; text: string; block_id?: string }> = [];
    blocks.forEach((b, i) => {
      if (b.problems.length) out.push({ kind: "incomplete", block_id: b.id, text: `Блок ${i + 1} не заполнен: ${b.problems[0]}` });
    });
    for (const w of words) {
      if (w.review_status !== "approved") out.push({ kind: "unapproved_word", text: `Слово «${w.lemma}» не утверждено — урок не войдёт в релиз, пока его не утвердят в «Словаре»` });
    }
    for (const b of blocks.filter((x) => x.block_type === "word_card" && x.props?.lexeme_id)) {
      if (!words.some((w) => w.id === b.props.lexeme_id)) out.push({ kind: "broken", block_id: b.id, text: "Карточка ссылается на слово, которого нет в словаре" });
    }
    if (!blocks.length) out.push({ kind: "empty", text: "В уроке нет блоков" });
    return out;
  }

  /** Слова для карточек — из словаря, не перепечатываются (раздел 11 ТЗ). */
  private async words(ids: string[]) {
    return this.db.query<{ id: string; lemma: string; review_status: string }>(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.homonym_index, l.review_status, l.lexeme_kind,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', se.id, 'sense_order', se.sense_order, 'labels', se.labels_raw,
                         'translations', (SELECT coalesce(jsonb_agg(t.text ORDER BY t.kind DESC, t.text), '[]')
                                          FROM lang.translations t WHERE t.sense_id = se.id AND t.language = 'ru')) ORDER BY se.sense_order)
                        FROM lang.senses se WHERE se.lexeme_id = l.id), '[]') AS senses,
              (SELECT e.location FROM lang.attestations a JOIN src.source_entries e ON e.id = a.source_entry_id
               WHERE a.lexeme_id = l.id LIMIT 1) AS skeleton_location
       FROM lang.lexemes l WHERE l.id = ANY($1::uuid[])`, [ids]);
  }

  // ------------------------------------------------------------------ блоки

  async addBlock(lessonId: string, type: BlockType, props: unknown | undefined, position: number | undefined, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      await this.lockLesson(c, lessonId);
      // Пустую заготовку можно создать; переданные props (вставка из библиотеки, карточка слова) — по схеме.
      const value = props === undefined ? EMPTY_PROPS[type] ?? {} : await this.checkProps(c, type, props);
      const { rows: siblings } = await c.query<{ id: string }>(
        `SELECT id FROM content.lesson_blocks WHERE lesson_id = $1 ORDER BY "order", id FOR UPDATE`, [lessonId]);
      const { rows: [b] } = await c.query(
        `INSERT INTO content.lesson_blocks(lesson_id, block_type, "order", schema_version, props, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
        [lessonId, type, siblings.length + 1, SCHEMA_VERSION, JSON.stringify(value ?? {}), actor.id]);
      if (position !== undefined && position < siblings.length) {
        const ids = siblings.map((s) => s.id);
        ids.splice(position, 0, b.id);
        await this.writeOrder(c, ids);
      }
      await this.revision(c, "content.lesson_blocks", b.id, null, b, actor);
      await this.touch(c, lessonId, actor);
      return { id: b.id as string };
    });
  }

  async patchBlock(id: string, props: unknown, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const b = await this.lockBlock(c, id);
      const value = await this.checkProps(c, b.block_type, props);
      if (JSON.stringify(value) === JSON.stringify(b.props)) return { changed: 0 };
      await c.query(
        `UPDATE content.lesson_blocks SET props = $2, schema_version = $3, updated_by = $4, updated_at = now() WHERE id = $1`,
        [id, JSON.stringify(value), SCHEMA_VERSION, actor.id]);
      await this.revision(c, "content.lesson_blocks", id, { props: b.props }, { props: value }, actor);
      await this.touch(c, b.lesson_id, actor);
      return { changed: 1 };
    });
  }

  async deleteBlock(id: string, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const b = await this.lockBlock(c, id);
      await c.query("DELETE FROM content.lesson_blocks WHERE id = $1", [id]);
      await this.revision(c, "content.lesson_blocks", id, b, null, actor);
      if (b.exercise_id) {                          // упражнение живёт в своём блоке — удаляется вместе с ним
        const { rows: [e] } = await c.query("DELETE FROM content.exercises WHERE id = $1 RETURNING *", [b.exercise_id]);
        if (e) await this.revision(c, "content.exercises", e.id, e, null, actor);
      }
      const { rows } = await c.query<{ id: string }>(
        `SELECT id FROM content.lesson_blocks WHERE lesson_id = $1 ORDER BY "order", id`, [b.lesson_id]);
      await this.writeOrder(c, rows.map((r) => r.id));
      await this.touch(c, b.lesson_id, actor);
      return { deleted: true };
    });
  }

  async moveBlock(id: string, position: number, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const b = await this.lockBlock(c, id);
      const { rows } = await c.query<{ id: string }>(
        `SELECT id FROM content.lesson_blocks WHERE lesson_id = $1 AND id <> $2 ORDER BY "order", id FOR UPDATE`, [b.lesson_id, id]);
      const ids = rows.map((r) => r.id);
      ids.splice(Math.min(position, ids.length), 0, id);
      const order = ids.indexOf(id) + 1;
      if (order === Number(b.order)) return { order };
      await this.writeOrder(c, ids);
      await this.revision(c, "content.lesson_blocks", id, { order: b.order }, { order }, actor);
      await this.touch(c, b.lesson_id, actor);
      return { order };
    });
  }

  // ------------------------------------------------------------------ внутреннее

  /** Схема типа + ссылки: слово и значение — из словаря, тема — из справочника грамматики. */
  private async checkProps(c: PoolClient, type: BlockType, props: unknown) {
    const r = parseProps(type, props);
    if (!r.ok) throw new BadRequestException({ message: r.errors[0], issues: r.errors });
    const p = r.props as Record<string, unknown>;
    if (type === "word_card") {
      const { rows: [l] } = await c.query("SELECT id FROM lang.lexemes WHERE id = $1 AND language = 'kt'", [p.lexeme_id]);
      if (!l) throw new BadRequestException("Слово не найдено в словаре");
      if (p.sense_id) {
        const { rowCount } = await c.query("SELECT 1 FROM lang.senses WHERE id = $1 AND lexeme_id = $2", [p.sense_id, p.lexeme_id]);
        if (!rowCount) throw new BadRequestException("Значение не из этого слова");
      }
    }
    if (MEDIA_TYPES.includes(type) && p.media_id) {
      const { rows: [m] } = await c.query<{ kind: string }>("SELECT kind FROM content.media WHERE id = $1", [p.media_id]);
      if (!m) throw new BadRequestException("Файл не найден в «Медиа»");
      if (m.kind !== type) throw new BadRequestException("Вид файла не совпадает с блоком (картинка, видео, аудио)");
    }
    if (type === "rule" && p.grammar_topic_id) {
      const { rowCount } = await c.query("SELECT 1 FROM content.grammar_topics WHERE id = $1", [p.grammar_topic_id]);
      if (!rowCount) throw new BadRequestException("Тема грамматики не найдена");
    }
    return p;
  }

  /** Урок изменён: кто и когда; проверенный или отправленный на проверку — снова черновик. */
  async touch(c: PoolClient, lessonId: string, actor: Actor) {
    const { rows: [old] } = await c.query<{ status: string }>(
      `SELECT o.status FROM content.lessons o WHERE o.id = $1`, [lessonId]);
    await c.query(
      `UPDATE content.lessons SET updated_by = $2, updated_at = now(), status = 'draft' WHERE id = $1`, [lessonId, actor.id]);
    if (old.status !== "draft") await this.revision(c, "content.lessons", lessonId, { status: old.status }, { status: "draft" }, actor);
  }

  private async lockLesson(c: PoolClient, id: string) {
    const { rowCount } = await c.query("SELECT 1 FROM content.lessons WHERE id = $1 FOR UPDATE", [id]);
    if (!rowCount) throw new NotFoundException("Урок не найден");
  }

  private async lockBlock(c: PoolClient, id: string) {
    const { rows: [b] } = await c.query<BlockRow>("SELECT * FROM content.lesson_blocks WHERE id = $1 FOR UPDATE", [id]);
    if (!b) throw new NotFoundException("Блок не найден");
    await this.lockLesson(c, b.lesson_id);
    return b;
  }

  private async writeOrder(c: PoolClient, ids: string[]) {
    if (!ids.length) return;
    await c.query(
      `UPDATE content.lesson_blocks x SET "order" = v.ord FROM unnest($1::uuid[]) WITH ORDINALITY AS v(id, ord)
       WHERE x.id = v.id AND x."order" IS DISTINCT FROM v.ord`, [ids]);
  }

  async revision(c: PoolClient, table: string, id: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       SELECT $1, $2, coalesce(max(version), 0) + 1, 'human', $3, $4, $5 FROM ops.revisions WHERE entity_table = $1 AND entity_id = $2`,
      [table, id, actor.id, oldValue == null ? null : JSON.stringify(oldValue), newValue == null ? null : JSON.stringify(newValue)]);
  }
}

/** Ошибки заполнения упражнения (схема типа) — то, что не пускает урок на проверку. */
function parseConfigErrors(e: { problems: string[]; presented: { problems: string[] } }): string | null {
  const own = e.problems.filter((p) => !e.presented.problems.includes(p));
  return own[0] ?? null;
}
