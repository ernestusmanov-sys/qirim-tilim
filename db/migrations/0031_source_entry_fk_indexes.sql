-- =========================================================
-- 0031 — индексы под ссылки на src.source_entries
-- =========================================================
-- Удаление пакета импорта (на стенде 2026-10-19: старые пакеты КРУ, 65 тыс. записей) шло больше 20 минут:
-- на каждую удаляемую запись база проверяет ссылки «дубль» (source_entries.duplicate_of_id) и «откуда
-- слово» (attestations.source_entry_id), а индексов под ними не было — каждый раз таблица целиком.
CREATE INDEX IF NOT EXISTS idx_source_entries_duplicate_of ON src.source_entries(duplicate_of_id) WHERE duplicate_of_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attestations_source_entry ON lang.attestations(source_entry_id);
