-- =========================================================
-- 0029 — владелец утверждает источник целиком (решение владельца 2026-10-18, 09-owner-decisions.md)
-- =========================================================
-- КРУ из dictionary.db обработан владельцем, вычитан и издан — это основа словаря. Проверять
-- каждое из 31 тыс. слов по отдельности (проверено → утверждено) владелец счёл лишним: он утверждает
-- импорт этого источника целиком сам, кнопкой в «Источниках» (POST /admin/sources/:id/approve-import).
-- Барьер не меняется: утвердить может только человек с ролью owner (0005, 0011); API проверяет роль.
-- Слова с открытым расхождением в общий пакет не входят — их решают по одному.

-- Отсылки «см.», «ср.», «ант.» утверждаются вместе со словом.
GRANT UPDATE (review_status) ON lang.lexeme_relations TO qirim_api;
-- Пакет импорта отмечается утверждённым (кто и когда).
GRANT UPDATE (status, confirmed_by, confirmed_at) ON src.import_batches TO qirim_api;

-- Выбор «всё, что пришло из источника»: значения, варианты и слова по source_id.
CREATE INDEX IF NOT EXISTS idx_attestations_source ON lang.attestations(source_id);
CREATE INDEX IF NOT EXISTS idx_attestations_sense ON lang.attestations(sense_id) WHERE sense_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attestations_variant ON lang.attestations(variant_id) WHERE variant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lexeme_relations_to ON lang.lexeme_relations(to_lexeme_id);
