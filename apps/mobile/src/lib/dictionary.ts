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
/** Версия формата поисковой строки: поменялась — словарь на телефоне пересобирается. */
export const SEARCH_FORMAT = 2;

/** Как в поиске: нижний регистр, без ударения, пробелы схлопнуты; «ё» и «е» не сливаются (решение этапа 5). */
export function normalizeSearch(s: string) {
  return s.normalize("NFD").replace(/́/g, "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

export const SHOWN_KINDS = new Set(["primary", "accepted"]);

export function shownTranslations(sense: DictWord["senses"][number]) {
  return sense.translations.filter((t) => SHOWN_KINDS.has(t.kind));
}

/** Поисковая строка: лемма, варианты, видимые переводы — через « | », с пробелами по краям (для «начала слова»). */
export function searchText(w: DictWord) {
  const parts = [w.lemma, ...(w.variants ?? []).map((v) => v.text), ...w.senses.flatMap((s) => shownTranslations(s).map((t) => t.text))];
  return ` ${parts.map(normalizeSearch).join(" | ")} `;
}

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
