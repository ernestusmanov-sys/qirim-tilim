/**
 * Поисковая строка словаря на телефоне — общая для приложения и API: сервер кладёт её в готовую базу
 * словаря (SQLite), телефон ищет по ней же. Ученик видит только основные и допустимые переводы:
 * недопустимые и дополнительные не показываются и не ищутся (раздел 20 ТЗ).
 */

/** Версия формата поисковой строки: поменялась — словарь на телефоне пересобирается. */
export const SEARCH_FORMAT = 2;

export const SHOWN_KINDS = new Set(["primary", "accepted"]);

export interface SearchableWord {
  lemma: string;
  variants?: Array<{ text: string }>;
  senses: Array<{ translations: Array<{ text: string; kind: string }> }>;
}

/** Как в поиске: нижний регистр, без ударения, пробелы схлопнуты; «ё» и «е» не сливаются (решение этапа 5). */
export function normalizeSearch(s: string) {
  return s.normalize("NFD").replace(/́/g, "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function shownTranslations<T extends { kind: string }>(sense: { translations: T[] }): T[] {
  return sense.translations.filter((t) => SHOWN_KINDS.has(t.kind));
}

/** Поисковая строка: лемма, варианты, видимые переводы — через « | », с пробелами по краям (для «начала слова»). */
export function searchText(w: SearchableWord) {
  const parts = [w.lemma, ...(w.variants ?? []).map((v) => v.text), ...w.senses.flatMap((s) => shownTranslations(s).map((t) => t.text))];
  return ` ${parts.map(normalizeSearch).join(" | ")} `;
}
