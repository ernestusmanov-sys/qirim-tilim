import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { ExerciseRow, ExerciseViews } from "../exercises/exercise-views.service";
import { BlockType, parseProps } from "../lessons/blocks";
import { mediaProblems, MediaRow } from "../media/media.service";

/** Блоки, которых ученик пока не увидит: медиа без файла (шаг 5), тест и повторение (этап 6). */
/** Ключ отпечатка структуры курса в content.releases.lesson_hashes (рядом с отпечатками уроков). */
const STRUCTURE_KEY = "__structure";
const MEDIA = ["image", "audio", "video"];
const LATER = ["test", "review"];

interface Block { id: string; lesson_id: string; block_type: BlockType; order: number; props: Record<string, unknown>; exercise_id: string | null }
interface LessonRow {
  id: string; title: string; goal: string | null; status: string; is_hidden: boolean; order: number;
  topic_id: string; topic: string; topic_goal: string | null; topic_order: number; section_id: string; section: string;
  section_order: number; level_id: string; level: string; level_title: string | null; level_order: number;
}
type Verdict = "included" | "held" | "skipped";

/**
 * Публикация курса (этап 4, шаг 4): релиз — неизменяемый снимок курса (content.releases), приложение
 * ученика читает только последний. В снимок входят только проверенные, не скрытые уроки, все слова
 * которых утверждены и все блоки заполнены; ссылки разрешены (слова и темы грамматики — внутри
 * снимка). Публикует только владелец (решение 5; барьер 0017). Прогресс ученика привязан к версии.
 */
@Injectable()
export class ReleasesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ExerciseViews) private readonly exerciseViews: ExerciseViews,
  ) {}

  async list() {
    return this.db.query(
      `SELECT r.id, r.version, r.note, r.summary, r.published_at, u.display_name AS published_by
       FROM content.releases r LEFT JOIN learn.users u ON u.id = r.published_by ORDER BY r.version DESC`);
  }

  async get(version: number) {
    const [r] = await this.db.query(
      `SELECT r.id, r.version, r.note, r.summary, r.snapshot, r.published_at, u.display_name AS published_by
       FROM content.releases r LEFT JOIN learn.users u ON u.id = r.published_by WHERE r.version = $1`, [version]);
    if (!r) throw new NotFoundException("Релиза с таким номером нет");
    return r;
  }

  /** Что войдёт в следующий релиз, что задержано и почему, и чем он отличается от прошлого. */
  async preview() {
    const { course_id, lessons, counts, diff, next_version, previous } = await this.build();
    return { course_id, lessons, counts, diff, next_version, previous };
  }

  async publish(note: string | null, actor: Actor) {
    if (actor.role !== "owner") throw new ForbiddenException("Публикует только владелец");
    const built = await this.build();
    if (!built.lessons.some((l) => l.verdict === "included")) throw new ConflictException("В релиз нечего включить: нет ни одного готового урока");
    if (built.previous && !built.diff.added.length && !built.diff.changed.length && !built.diff.removed.length && !built.diff.reordered) {
      throw new ConflictException(`Релиз ${built.previous.version} уже совпадает с этим — публиковать нечего`);
    }
    return this.db.tx(actor.id, async (c) => {
      // Порядок версий — под блокировкой курса: два одновременных «Опубликовать» не получат один номер.
      await c.query("SELECT id FROM content.courses WHERE id = $1 FOR UPDATE", [built.course_id]);
      const { rows: [{ v }] } = await c.query<{ v: number }>(
        "SELECT coalesce(max(version), 0) + 1 AS v FROM content.releases WHERE course_id = $1", [built.course_id]);
      const summary = { lessons: built.counts.included, held: built.counts.held, ...built.diff };
      const { rows: [r] } = await c.query(
        `INSERT INTO content.releases(course_id, version, snapshot, published_by, note, summary, lesson_hashes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, version, published_at`,
        [built.course_id, v, JSON.stringify({ ...built.snapshot, version: v }), actor.id, note, JSON.stringify(summary),
         JSON.stringify({ ...built.hashes, [STRUCTURE_KEY]: built.structure })]);
      // Файлы релиза становятся доступны ученику (GET /media/:id) — с первого релиза, где они есть.
      await c.query("UPDATE content.media SET first_published_at = now() WHERE id = ANY($1::uuid[]) AND first_published_at IS NULL", [built.media]);
      await c.query(
        `INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, 'release.publish', 'content.releases', $2, $3)`,
        [actor.id, r.id, JSON.stringify({ version: v, ...summary })]);
      return { version: r.version as number, published_at: r.published_at, ...summary };
    });
  }

  // ------------------------------------------------------------------ снимок

  private async build() {
    const [course] = await this.db.query<{ id: string; title: string; description: string | null }>(
      "SELECT id, title, description FROM content.courses ORDER BY created_at LIMIT 1");
    if (!course) throw new NotFoundException("Курса нет");
    const lessons = await this.db.query<LessonRow>(
      `SELECT ls.id, ls.title, ls.goal, ls.status, ls.is_hidden, ls."order",
              t.id AS topic_id, t.title AS topic, t.goal AS topic_goal, t."order" AS topic_order,
              s.id AS section_id, s.title AS section, s."order" AS section_order,
              l.id AS level_id, l.code AS level, l.title AS level_title, l."order" AS level_order
       FROM content.lessons ls JOIN content.topics t ON t.id = ls.topic_id JOIN content.sections s ON s.id = t.section_id
       JOIN content.levels l ON l.id = s.level_id WHERE l.course_id = $1
       ORDER BY l."order", s."order", t."order", ls."order"`, [course.id]);
    const blocks = await this.db.query<Block>(
      `SELECT b.id, b.lesson_id, b.block_type, b."order", b.props, b.exercise_id FROM content.lesson_blocks b
       WHERE b.lesson_id = ANY($1::uuid[]) ORDER BY b.lesson_id, b."order"`, [lessons.map((l) => l.id)]);
    const lexIds = [...new Set(blocks.filter((b) => b.block_type === "word_card").map((b) => String(b.props.lexeme_id)))];
    const words = new Map((await this.db.query<{ id: string; lemma: string; homonym_index: number | null; review_status: string; senses: unknown[] }>(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.homonym_index, l.review_status,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', se.id, 'order', se.sense_order, 'labels', se.labels_raw,
                 'translations', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', t.text, 'kind', t.kind, 'usage_label', t.usage_label)
                                  ORDER BY t.kind DESC, t.text), '[]') FROM lang.translations t
                                  WHERE t.sense_id = se.id AND t.review_status = 'approved' AND t.language = 'ru'))
                 ORDER BY se.sense_order) FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved'), '[]') AS senses
       FROM lang.lexemes l WHERE l.id = ANY($1::uuid[])`, [lexIds])).map((w) => [w.id, w]));
    const topicIds = [...new Set(blocks.filter((b) => b.block_type === "rule" && b.props.grammar_topic_id).map((b) => String(b.props.grammar_topic_id)))];
    const grammar = new Map((await this.db.query<{ id: string; title: string; explanation_md: string | null; examples: unknown }>(
      "SELECT id, title, explanation_md, examples FROM content.grammar_topics WHERE id = ANY($1::uuid[])", [topicIds])).map((g) => [g.id, g]));

    // Упражнения (этап 5, шаг 4): в релизе — задание и ключ проверки (приложение проверяет без сети);
    // слова и переводы — только утверждённые.
    const exercises = new Map((await this.exerciseViews.views(await this.db.query<ExerciseRow>(
      `SELECT id, lesson_id, exercise_type, title, config, schema_version, updated_at FROM content.exercises
       WHERE lesson_id = ANY($1::uuid[])`, [lessons.map((l) => l.id)]), { approvedOnly: true })).map((e) => [e.id, e]));
    const mediaIds = [...new Set([
      ...blocks.filter((b) => MEDIA.includes(b.block_type) && b.props.media_id).map((b) => String(b.props.media_id)),
      ...[...exercises.values()].map((e) => e.config.media_id).filter(Boolean).map(String)])];
    const media = new Map((await this.db.query<MediaRow>(
      `SELECT id, kind, origin, external_url, caption_ru, author, source_page, license, generator FROM content.media
       WHERE id = ANY($1::uuid[])`, [mediaIds])).map((m) => [m.id, m]));
    const usedMedia = new Set<string>();
    const out: Array<{ id: string; title: string; path: string; status: string; verdict: Verdict; reasons: string[]; omitted: number }> = [];
    const hashes: Record<string, string> = {};
    const tree = new Map<string, { level: LessonRow; sections: Map<string, { s: LessonRow; topics: Map<string, { t: LessonRow; lessons: unknown[] }> }> }>();
    for (const l of lessons) {
      const path = `${l.level} › ${l.section} › ${l.topic}`;
      const reasons: string[] = [];
      if (l.is_hidden) { out.push({ id: l.id, title: l.title, path, status: l.status, verdict: "skipped", reasons: ["скрыт"], omitted: 0 }); continue; }
      if (l.status !== "reviewed") {
        out.push({ id: l.id, title: l.title, path, status: l.status, verdict: "skipped", reasons: [l.status === "draft" ? "черновик" : "на проверке"], omitted: 0 });
        continue;
      }
      const mine = blocks.filter((b) => b.lesson_id === l.id);
      const resolved: unknown[] = [];
      const lessonMedia: string[] = [];
      let omitted = 0;
      for (const b of mine) {
        if (LATER.includes(b.block_type) || (MEDIA.includes(b.block_type) && !b.props.media_id)) { omitted++; continue; }
        if (!parseProps(b.block_type, b.props).ok) { reasons.push(`незаполненный блок «${b.block_type}»`); continue; }
        if (b.block_type === "exercise") {
          const e = b.exercise_id ? exercises.get(b.exercise_id) : undefined;
          if (!e) { reasons.push("блок «упражнение» без упражнения"); continue; }
          if (!e.ready) { reasons.push(`упражнение${e.title ? ` «${e.title}»` : ""}: ${e.problems[0]}`); continue; }
          if (e.config.media_id) {
            const m = media.get(String(e.config.media_id));
            const problems = m ? mediaProblems(m) : ["файла нет"];
            if (problems.length) { reasons.push(`упражнение: картинка — ${problems.join(", ")}`); continue; }
            lessonMedia.push(m!.id);
          }
          // trains — какие значения слов тренирует упражнение: ответ ученика идёт в их SRS (этап 6).
          const { task, key, type, title, id, trains } = e.presented;
          resolved.push({ type: "exercise", exercise: { id, type, title, task, key, trains } });
          continue;
        }
        const { source, ...props } = b.props as Record<string, unknown> & { source?: { label?: string } };
        const attribution = source?.label ? { source: source.label } : {};
        if (MEDIA.includes(b.block_type)) {
          const m = media.get(String(props.media_id));
          if (!m) { reasons.push("блок ссылается на файл, которого нет"); continue; }
          const problems = mediaProblems(m);
          if (problems.length) { reasons.push(`файл «${m.caption_ru || "без подписи"}»: ${problems.join(", ")}`); continue; }
          lessonMedia.push(m.id);
          resolved.push({ type: b.block_type, media: {
            id: m.id, kind: m.kind, caption: m.caption_ru, url: m.external_url ?? `/media/${m.id}`, external: !!m.external_url,
            attribution: { origin: m.origin, author: m.author, license: m.license, source_page: m.source_page, generator: m.generator },
          } });
          continue;
        }
        if (b.block_type === "word_card") {
          const w = words.get(String(props.lexeme_id));
          if (!w) { reasons.push("карточка ссылается на слово, которого нет"); continue; }
          if (w.review_status !== "approved") { reasons.push(`слово «${w.lemma}» не утверждено`); continue; }
          const senses = (w.senses as Array<{ id: string }>).filter((s) => !props.sense_id || s.id === props.sense_id);
          if (!senses.length) { reasons.push(`у слова «${w.lemma}» нет утверждённого значения для карточки`); continue; }
          resolved.push({ type: "word_card", word: { id: w.id, lemma: w.lemma, homonym_index: w.homonym_index, senses } });
        } else if (b.block_type === "rule") {
          const g = props.grammar_topic_id ? grammar.get(String(props.grammar_topic_id)) : null;
          resolved.push({ type: "rule", note: props.note ?? "", grammar: g ? { id: g.id, title: g.title, explanation_md: g.explanation_md, examples: g.examples } : null });
        } else {
          resolved.push({ type: b.block_type, ...props, ...attribution });
        }
      }
      if (!resolved.length && !reasons.length) reasons.push("нет блоков, которые ученик может увидеть");
      if (reasons.length) {
        out.push({ id: l.id, title: l.title, path, status: l.status, verdict: "held", reasons: [...new Set(reasons)], omitted });
        continue;
      }
      out.push({ id: l.id, title: l.title, path, status: l.status, verdict: "included", reasons: [], omitted });
      for (const id of lessonMedia) usedMedia.add(id);
      const lessonSnap = { id: l.id, title: l.title, goal: l.goal, blocks: resolved };
      hashes[l.id] = createHash("sha256").update(JSON.stringify(lessonSnap)).digest("hex");
      const lv = tree.get(l.level_id) ?? { level: l, sections: new Map() };
      const sc = lv.sections.get(l.section_id) ?? { s: l, topics: new Map() };
      const tp = sc.topics.get(l.topic_id) ?? { t: l, lessons: [] };
      tp.lessons.push(lessonSnap);
      sc.topics.set(l.topic_id, tp);
      lv.sections.set(l.section_id, sc);
      tree.set(l.level_id, lv);
    }

    const snapshot = {
      course: { id: course.id, title: course.title, description: course.description },
      levels: [...tree.values()].map(({ level, sections }) => ({
        code: level.level, title: level.level_title,
        sections: [...sections.values()].map(({ s, topics }) => ({
          title: s.section,
          topics: [...topics.values()].map(({ t, lessons: ls }) => ({ title: t.topic, goal: t.topic_goal, lessons: ls })),
        })),
      })),
    };
    const [previous] = await this.db.query<{ version: number; lesson_hashes: Record<string, string>; published_at: string }>(
      "SELECT version, lesson_hashes, published_at FROM content.releases WHERE course_id = $1 ORDER BY version DESC LIMIT 1", [course.id]);
    const { [STRUCTURE_KEY]: prevStructure, ...prev } = previous?.lesson_hashes ?? {};
    const title = (id: string) => out.find((x) => x.id === id)?.title ?? id;
    // Порядок и состав курса (уровни, разделы, темы, уроки по порядку): перестановка темы — тоже изменение
    // курса, хотя ни один урок не поменялся (2026-10-19: «Ступень 1» по порядку черновика не публиковалась).
    const structure = createHash("sha256").update(JSON.stringify(snapshot.levels.map((lv) => [lv.code, lv.title,
      lv.sections.map((s) => [s.title, s.topics.map((t) => [t.title, t.goal, (t.lessons as { id: string }[]).map((x) => x.id)])])]))).digest("hex");
    const added = Object.keys(hashes).filter((id) => !prev[id]).map(title);
    const removed = Object.keys(prev).filter((id) => !hashes[id]).map(title);
    // «Порядок изменился» — только когда состав уроков тот же: добавление и удаление и так видны.
    const reordered = !!previous && prevStructure !== structure && !added.length && !removed.length;
    const diff: { added: string[]; changed: string[]; removed: string[]; reordered?: true } = {
      added,
      changed: Object.keys(hashes).filter((id) => prev[id] && prev[id] !== hashes[id]).map(title),
      removed,
      ...(reordered && { reordered: true as const }),
    };
    const counts = { included: out.filter((x) => x.verdict === "included").length, held: out.filter((x) => x.verdict === "held").length,
      skipped: out.filter((x) => x.verdict === "skipped").length };
    return { course_id: course.id, lessons: out, counts, diff, next_version: (previous?.version ?? 0) + 1,
      previous: previous ? { version: previous.version, published_at: previous.published_at } : null, snapshot, hashes, structure,
      media: [...usedMedia] };
  }
}
