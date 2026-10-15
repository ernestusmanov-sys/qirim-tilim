import { z } from "zod";

/**
 * Схемы блоков урока (этап 4, шаг 2; раздел 17 ТЗ). У каждого типа — своя форма `props`, версия
 * схемы — `schema_version` (сейчас 1). Крымскотатарский текст — только кириллица: латиницы в уроках
 * пока нет (решение владельца 9). Языковые данные слова блок не хранит — только ссылку на слово
 * (раздел 11 ТЗ: «языковые данные → API → приложение»).
 */

export const SCHEMA_VERSION = 1;

const Kt = z.string().trim().max(2000);                 // крымскотатарский текст
const Ru = z.string().trim().max(4000);                 // русский: перевод или пояснение
const Uuid = z.string().uuid();

/** Откуда взят текст блока — для «Из библиотеки» (шаг 3) и режима «Источник». */
export const SourceRef = z.object({
  kind: z.enum(["library", "source_entry"]),
  ref: z.string().max(200),                             // id материала библиотеки или записи источника
  label: z.string().trim().max(500),                    // «Этикет…», абзац 241 — как видит автор
}).nullish();

const Pair = z.object({ kt: Kt.min(1, "Нужен крымскотатарский текст"), ru: Ru.default("") });

export const BLOCK_PROPS = {
  text: z.object({ ru: Ru.min(1, "Пустой текст"), source: SourceRef }),
  rule: z.object({ grammar_topic_id: Uuid.nullable(), note: Ru.default("") }),
  word_card: z.object({ lexeme_id: Uuid, sense_id: Uuid.nullish() }),
  example: z.object({ items: z.array(Pair).min(1, "Нужен хотя бы один пример").max(40), source: SourceRef }),
  table: z.object({
    columns: z.array(z.string().trim().max(200)).min(1).max(8),
    rows: z.array(z.array(z.string().trim().max(1000)).max(8)).max(60),
    source: SourceRef,
  }).refine((t) => t.rows.every((r) => r.length === t.columns.length), "В каждой строке столько ячеек, сколько столбцов"),
  dialogue: z.object({
    turns: z.array(z.object({ speaker: z.string().trim().max(80).default(""), kt: Kt.min(1, "Пустая реплика"), ru: Ru.default("") }))
      .min(1, "Нужна хотя бы одна реплика").max(60),
    source: SourceRef,
  }),
  reading: z.object({ title: z.string().trim().max(200).default(""), kt: Kt.min(1, "Пустой текст"), ru: Ru.default(""), source: SourceRef }),
  // Медиа — шаг 5: пока блок без файла, только подпись.
  image: z.object({ media_id: Uuid.nullish(), caption: Ru.default("") }),
  audio: z.object({ media_id: Uuid.nullish(), caption: Ru.default("") }),
  video: z.object({ media_id: Uuid.nullish(), caption: Ru.default("") }),
  // Упражнения — этап 5: место в уроке с пометкой автора.
  exercise: z.object({ note: Ru.default("") }),
  test: z.object({ note: Ru.default("") }),
  review: z.object({ note: Ru.default("") }),
} as const;

export type BlockType = keyof typeof BLOCK_PROPS;
export const BLOCK_TYPES = Object.keys(BLOCK_PROPS) as BlockType[];

/** Блок без содержимого — кнопка «Добавить блок» создаёт его, автор заполняет в конструкторе. */
export const EMPTY_PROPS: Record<BlockType, unknown> = {
  text: { ru: "" }, rule: { grammar_topic_id: null, note: "" }, word_card: null,
  example: { items: [{ kt: "", ru: "" }] }, table: { columns: ["", ""], rows: [["", ""]] },
  dialogue: { turns: [{ speaker: "", kt: "", ru: "" }] }, reading: { title: "", kt: "", ru: "" },
  image: { media_id: null, caption: "" }, audio: { media_id: null, caption: "" }, video: { media_id: null, caption: "" },
  exercise: { note: "" }, test: { note: "" }, review: { note: "" },
};

/** Проверить props блока; ошибки — по-русски, как их увидит автор. */
export function parseProps(type: BlockType, props: unknown): { ok: true; props: unknown } | { ok: false; errors: string[] } {
  const r = BLOCK_PROPS[type].safeParse(props);
  if (r.success) return { ok: true, props: r.data };
  return { ok: false, errors: r.error.issues.map((i) => i.message) };
}

/** Есть ли в блоке крымскотатарский текст — его проверяет проверяющий (шаг 4). */
export function hasKtText(type: BlockType): boolean {
  return ["example", "dialogue", "reading", "table", "text"].includes(type);
}
