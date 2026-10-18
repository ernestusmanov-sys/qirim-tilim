-- =========================================================
-- 0024 — индексы для выборок «слово → значения → переводы → свидетельства»
-- =========================================================
-- Найдено на тестовом стенде Render (2026-10-18, 13 949 утверждённых слов): словарный пакет для
-- приложения (`/learn/dictionary`) не отдавался за 2 минуты — у значений и переводов не было индекса по
-- родителю, и каждый вложенный подзапрос читал таблицу целиком (2 000 слов × 15 000 строк). Те же
-- выборки делают карточка слова в админке, релиз и упражнения.

CREATE INDEX IF NOT EXISTS idx_senses_lexeme ON lang.senses(lexeme_id, sense_order);
CREATE INDEX IF NOT EXISTS idx_translations_sense ON lang.translations(sense_id);
CREATE INDEX IF NOT EXISTS idx_attestations_lexeme ON lang.attestations(lexeme_id);
