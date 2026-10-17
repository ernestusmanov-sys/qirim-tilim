import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { BlockType } from "../lessons/blocks";
import { ExercisesService } from "../exercises/exercises.service";
import { LessonsService } from "../lessons/lessons.service";

/**
 * Библиотека материалов (этап 4, шаг 3): материалы владельца, загруженные в src.source_entries
 * (уроки «Сейран оджанынъ дерслери», «Культура речи», «Этикет»; с 2026-10-16 — пособия, самоучитель,
 * стихи и сказки), — только чтение, с
 * источником и местом. Это не пособие (решение владельца 7): уроки составляются самостоятельно,
 * отсюда текст копируется в блок урока со ссылкой на исходную запись, сам материал не меняется.
 */
export const MATERIALS = {
  lessons: { kind: "lesson_block", label: "Уроки «Сейран оджанынъ дерслери»" },
  speech_errors: { kind: "error_example", label: "«Культура речи»: ошибки" },
  speech_appendix: { kind: "appendix_item", label: "«Культура речи»: приложения" },
  etiquette: { kind: "etiquette_section", label: "«Этикет крымских татар»" },
  // Решение владельца 2026-10-16: самоучитель, пособия, программы; стихи, сказки и тексты Сейрана оджи.
  textbooks: { kind: "textbook_section", label: "Пособия и самоучитель С. М. Усеинова" },
  reading: { kind: "reading_text", label: "Стихи, сказки и тексты Сейрана оджи" },
} as const;
export type Material = keyof typeof MATERIALS;
const KIND_TO_MATERIAL = Object.fromEntries(Object.entries(MATERIALS).map(([m, v]) => [v.kind, m])) as Record<string, Material>;
/** Служебные блоки уроков — заголовки без текста — в библиотеку не попадают. */
const SKIP_TYPES = ["heading_only", "lesson_heading"];

export type InsertAs = "example" | "table" | "dialogue" | "reading" | "find_error";
const LIMITS = { example: 40, table: 60, dialogue: 60 };

interface EntryRow {
  id: string; entry_kind: string; headword_raw: string | null; body_raw: string | null; section: string | null;
  location: string | null; parse_status: string; parsed: Record<string, unknown> | null; source: string;
  file: string; edition_date: string | null;
}
interface Pair { kt: string; ru: string }

const BASE = `
  FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
  JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
  WHERE e.entry_kind = ANY($1::text[])
    AND NOT (e.entry_kind = 'lesson_block' AND e.parsed->>'type' = ANY($2::text[]))`;
const COLS = `e.id, e.entry_kind, e.headword_raw, e.body_raw, e.section, e.location, e.parse_status, e.parsed,
  s.title AS source, f.original_name AS file, f.edition_date::text AS edition_date`;

@Injectable()
export class LibraryService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(LessonsService) private readonly lessons: LessonsService,
    @Inject(ExercisesService) private readonly exercises: ExercisesService,
  ) {}

  async summary() {
    const rows = await this.db.query<{ kind: string; type: string | null; n: number }>(
      `SELECT e.entry_kind AS kind, e.parsed->>'type' AS type, count(*)::int AS n ${BASE} GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
      [Object.values(MATERIALS).map((m) => m.kind), SKIP_TYPES]);
    return Object.fromEntries(Object.entries(MATERIALS).map(([m, v]) => {
      const mine = rows.filter((r) => r.kind === v.kind);
      return [m, {
        label: v.label, total: mine.reduce((a, r) => a + r.n, 0),
        types: m === "lessons" || m === "etiquette" ? Object.fromEntries(mine.map((r) => [r.type ?? "—", r.n])) : {},
      }];
    }));
  }

  async list(q: { material?: Material; type?: string; q?: string; limit: number; offset: number }) {
    const params: unknown[] = [q.material ? [MATERIALS[q.material].kind] : Object.values(MATERIALS).map((m) => m.kind), SKIP_TYPES];
    const where: string[] = [];
    if (q.type) { params.push(q.type); where.push(`e.parsed->>'type' = $${params.length}`); }
    if (q.q) {
      params.push(`%${q.q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
      where.push(`(lower(e.body_raw) LIKE $${params.length} OR lower(coalesce(e.headword_raw, '')) LIKE $${params.length})`);
    }
    params.push(q.limit, q.offset);
    const rows = await this.db.query<EntryRow & { total: string; used: number }>(
      `SELECT ${COLS}, count(*) OVER () AS total,
              (SELECT count(*)::int FROM content.lesson_blocks lb WHERE lb.props->'source'->>'ref' = e.id::text) AS used
       ${BASE} ${where.map((w) => `AND ${w}`).join(" ")}
       ORDER BY e.entry_kind, b.id, e.ordinal LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    return { total: rows.length ? Number(rows[0].total) : 0, items: rows.map((r) => ({ ...this.view(r), used_in: r.used })) };
  }

  async get(id: string) {
    const r = await this.row(id);
    const used = await this.db.query(
      `SELECT DISTINCT ls.id, ls.title, ls.status FROM content.lesson_blocks lb JOIN content.lessons ls ON ls.id = lb.lesson_id
       WHERE lb.props->'source'->>'ref' = $1 ORDER BY ls.title`, [id]);
    const v = this.view(r);
    return { ...v, used_in: used, formats: this.formats(v) };
  }

  /** Вставить материал в урок блоком выбранного вида; в блоке — копия текста и ссылка на запись. */
  async insert(id: string, lessonId: string, as: InsertAs, position: number | undefined, actor: Actor) {
    const v = this.view(await this.row(id));
    if (!this.formats(v).includes(as)) throw new BadRequestException("Этот материал так не вставить — выберите другой вид блока");
    const source = { kind: "library" as const, ref: id, label: v.label.slice(0, 500) };
    if (as === "find_error") {                    // этап 5, шаг 5: «ошибка → правильно» → упражнение «найди ошибку»
      const config = findErrorConfig(v.wrong ?? [], v.right ?? [], v.text.join(" "), source);
      if (!config) throw new BadRequestException("В примере не найдены ошибочный и правильный вариант");
      const { id: exerciseId, block_id } = await this.exercises.create(lessonId, "find_error", config, "Найдите ошибку", position, actor);
      return { block_id, exercise_id: exerciseId, truncated: 0 };
    }
    const pairs = v.pairs.filter((p) => p.kt);
    let props: Record<string, unknown>;
    let truncated = 0;
    if (as === "example") {
      truncated = Math.max(0, pairs.length - LIMITS.example);
      props = { items: pairs.slice(0, LIMITS.example), source };
    } else if (as === "table") {
      truncated = Math.max(0, pairs.length - LIMITS.table);
      props = { columns: ["Крымскотатарский", "Русский"], rows: pairs.slice(0, LIMITS.table).map((p) => [p.kt, p.ru]), source };
    } else if (as === "dialogue") {
      const turns = splitTurns(v.text);
      truncated = Math.max(0, turns.length - LIMITS.dialogue);
      props = { turns: turns.slice(0, LIMITS.dialogue).map((kt) => ({ speaker: "", kt: kt.slice(0, 2000), ru: "" })), source };
    } else {
      props = { title: (v.title ?? "").slice(0, 200), kt: v.text.join("\n").slice(0, 2000), ru: "", source };
    }
    const { id: blockId } = await this.lessons.addBlock(lessonId, as as BlockType, props, position, actor);
    return { block_id: blockId, truncated };
  }

  // ------------------------------------------------------------------ внутреннее

  private async row(id: string) {
    const [r] = await this.db.query<EntryRow>(`SELECT ${COLS} ${BASE} AND e.id = $3`,
      [Object.values(MATERIALS).map((m) => m.kind), SKIP_TYPES, id]);
    if (!r) throw new NotFoundException("Материал не найден в библиотеке");
    return r;
  }

  private view(r: EntryRow) {
    const p = r.parsed ?? {};
    const material = KIND_TO_MATERIAL[r.entry_kind];
    const type = material === "lessons" || material === "etiquette" ? String(p.type ?? "")
      : material === "speech_errors" ? "error" : material === "speech_appendix" ? "appendix" : "text";
    const text = Array.isArray(p.text) ? (p.text as string[]) : [r.body_raw ?? ""];
    const title = material === "lessons" ? (p.rubric as string | null) ?? null : r.headword_raw;
    const book = material === "textbooks" || material === "reading";
    const lesson = material === "lessons" ? (p.lesson as number | null) : null;
    // У книги библиотеки раздел (section) — название книги, оно уже в источнике.
    const label = [`${r.source}${lesson ? `, урок ${lesson}` : ""}`, r.section && material !== "lessons" && !book ? r.section : null,
      title ? `«${title}»` : null, r.location].filter(Boolean).join(" · ");
    return {
      id: r.id, material, type, title, lesson, section: r.section, location: r.location, source: r.source, file: r.file,
      edition_date: r.edition_date, parse_status: r.parse_status, text, pairs: pairsOf(material, p), label,
      wrong: material === "speech_errors" ? (p.wrong as string[] | undefined) ?? [] : undefined,
      right: material === "speech_errors" ? (p.right as string[] | undefined) ?? [] : undefined,
    };
  }

  private formats(v: { type: string; pairs: Pair[]; text: string[]; wrong?: string[]; right?: string[] }): InsertAs[] {
    const out: InsertAs[] = [];
    if (v.pairs.some((p) => p.kt)) out.push("example", "table");
    if (v.type === "dialogue") out.push("dialogue");
    if (v.text.join("").trim()) out.push("reading");
    if (v.type === "error" && findErrorConfig(v.wrong ?? [], v.right ?? [], "", null)) out.push("find_error");
    return out;
  }
}

/** Пары КТ–РУ: у уроков — items, у приложений — kt[] + ru, у этикета — formulas (кандидаты). */
function pairsOf(material: Material, p: Record<string, unknown>): Pair[] {
  const join = (kt: unknown) => (Array.isArray(kt) ? kt.join(", ") : String(kt ?? "")).trim();
  if (material === "lessons" && Array.isArray(p.items)) {
    return (p.items as Array<{ kt?: unknown; ru?: unknown }>).map((x) => ({ kt: join(x.kt), ru: String(x.ru ?? "").trim() }));
  }
  if (material === "speech_appendix") return [{ kt: join(p.kt), ru: String(p.ru ?? "").trim() }];
  if (material === "etiquette" && Array.isArray(p.formulas)) {
    return (p.formulas as Array<{ kt?: unknown; ru?: unknown }>).map((x) => ({ kt: join(x.kt), ru: String(x.ru ?? "").trim() }));
  }
  return [];
}

/**
 * «Ярдым косьтердинъиз» → «Ярдым эттинъиз»: предложение — ошибочный вариант, слово с ошибкой — первое,
 * которое отличается от правильного; правильное — слово на том же месте (если число слов разное — весь
 * правильный вариант). Объяснение — текст примера из «Культуры речи».
 */
export function findErrorConfig(wrong: string[], right: string[], explanation: string, source: unknown) {
  const w = (wrong[0] ?? "").trim(), r = (right[0] ?? "").trim();
  if (!w || !r) return null;
  const wt = w.split(/\s+/), rt = r.split(/\s+/);
  const norm = (x: string) => x.toLowerCase().replace(/[.,!?;:«»"]/g, "");
  let i = wt.findIndex((t, k) => norm(t) !== norm(rt[k] ?? ""));
  if (i < 0) return null;
  if (i >= wt.length) i = wt.length - 1;
  const correction = wt.length === rt.length ? rt[i] : r;
  return { sentence: w.slice(0, 2000), error_index: i, correction: correction.slice(0, 2000), explanation: explanation.slice(0, 4000), source };
}

/** Реплики диалога: строки, начинающиеся с тире; у «Этикета» реплики в одном абзаце через « - ». */
export function splitTurns(text: string[]): string[] {
  return text.flatMap((line) => line.split(/(?:^|\s)[–—-]\s+/)).map((t) => t.trim()).filter(Boolean);
}
