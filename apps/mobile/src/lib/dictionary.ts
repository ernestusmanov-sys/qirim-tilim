import { normalizeSearch } from "@qirim/answer-check";

/**
 * Словарь на телефоне (раздел 23 ТЗ): поисковая строка слова и порядок результатов. Чистые функции —
 * без базы, покрыты тестами. Ученик видит только утверждённое (пакет с сервера) и только основные и
 * допустимые переводы: недопустимые и дополнительные не показываются (раздел 20 ТЗ).
 */

export interface DictWord {
  /** «ru» — статья русско-крымскотатарской части (заглавие — русское слово, решение владельца 2026-10-19); нет поля — «kt». */
  lang?: "kt" | "ru";
  id: string; lemma: string; homonym_index: number | null; kind: string; pos: string | null; stress: number[] | null; grammar_note: string | null;
  senses: Array<{ id: string; order: number; labels: string[] | null; government_ru: string | null; gloss?: string | null;
    translations: Array<{ text: string; kind: string; usage_label: string | null }> }>;
  variants: Array<{ text: string; kind: string; source: string | null }>;
  sources: string[];
  /** Компактный пакет (сервер с 2026-10-23): источники — номерами в списке пакета (kv «dictionary_sources»), sources — пустой. */
  src?: number[];
  /** Статья словаря дословно (КРУ, решение владельца 2026-10-18); в пакетах до 0.2.2 поля нет. */
  articles?: string[];
}
// Поисковая строка — общая с API (он кладёт её в готовую базу словаря): packages/answer-check/src/dictionary-search.ts.
export { normalizeSearch, SEARCH_FORMAT, searchText, SHOWN_KINDS, shownTranslations } from "@qirim/answer-check";

/**
 * Порядок результатов: точное совпадение леммы → лемма начинается с запроса → слово перевода или
 * варианта начинается с запроса → запрос где-то внутри; при равенстве — короче лемма, затем по алфавиту.
 */
export function rank(q: string, lemma: string, search: string): number {
  const l = normalizeSearch(lemma);
  if (l === q) return 0;
  if (l.startsWith(q)) return 1;
  if (search.includes(` ${q}`) || search.includes(`|${q}`)) return 2;
  return 3;
}

/** Лемма со знаком ударения: позиции — индексы ударных букв с нуля (как в разборе словарей, Фаза 0). */
export function withStress(lemma: string, positions: number[] | null): string {
  if (!positions?.length) return lemma;
  const set = new Set(positions);
  return [...lemma].map((ch, i) => (set.has(i) ? `${ch}\u0301` : ch)).join("");
}
