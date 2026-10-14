-- Qırım Tilim — 0003: кандидат в лексемы бывает и русским (2026-10-14).
-- После 0002 у src.lexeme_candidates есть колонка "language" ('kt' | 'ru'): крт.-рус. словарь и
-- фразеология дают русские переводы как кандидаты. Имя kt_text для них вводит в заблуждение.

ALTER TABLE src.lexeme_candidates RENAME COLUMN kt_text TO "text";
COMMENT ON COLUMN src.lexeme_candidates."text" IS
    'Кандидат как в источнике (после разбора), на языке из колонки language.';
CREATE INDEX idx_lexeme_candidates_text_trgm ON src.lexeme_candidates USING gin ("text" gin_trgm_ops);
CREATE INDEX idx_lexeme_candidates_sense ON src.lexeme_candidates(entry_sense_id);
CREATE INDEX idx_entry_senses_entry ON src.entry_senses(source_entry_id);
CREATE INDEX idx_import_issues_entry ON src.import_issues(source_entry_id);
