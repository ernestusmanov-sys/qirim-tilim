-- =========================================================
-- 0013 — этап 3, шаг 2: «Источники» — юридическая история контента (ТЗ, раздел 44)
-- =========================================================
-- Что, чьё, какой редакции и на каких правах. Сами записи источников только читаются (правило 5);
-- владелец заполняет недостающие сведения об источнике: автор, год, издатель, права.

ALTER TABLE src.sources
    -- primary — основной источник словаря; secondary — для сверки (dictionary.db, решение владельца);
    -- external — внешний, на него только ссылаются статьи (И.Г., Б.Ч., Codex Cumanicus) — не копируется.
    ADD COLUMN source_role text NOT NULL DEFAULT 'primary' CHECK (source_role IN ('primary', 'secondary', 'external')),
    -- Права: granted — есть (решение владельца 5: права на архив С. М. Усеинова), public_domain,
    -- not_needed — внешний, текст не копируется, unknown — не выяснено.
    ADD COLUMN rights_status text NOT NULL DEFAULT 'unknown'
        CHECK (rights_status IN ('granted', 'public_domain', 'not_needed', 'unknown')),
    ADD COLUMN legal_updated_at timestamptz,
    ADD COLUMN legal_updated_by uuid REFERENCES learn.users(id);

-- Сведения, известные из решений владельца (09-owner-decisions.md): внешние — без файлов;
-- dictionary.db — вторичный, для сверки; права на архив есть (решение 5).
UPDATE src.sources s SET source_role = 'external', rights_status = 'not_needed'
 WHERE NOT EXISTS (SELECT 1 FROM src.source_files f WHERE f.source_id = s.id);
UPDATE src.sources SET source_role = 'secondary' WHERE title = 'dictionary.db (Lügat)';
UPDATE src.sources SET rights_status = 'granted' WHERE source_role = 'primary' AND author LIKE '%Усеинов%';

-- Юридические поля из API меняет только владелец (в API тоже проверяется). Импорт и миграции
-- работают от владельца схем и этот триггер не задевают.
CREATE OR REPLACE FUNCTION ops.sources_owner_only() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE uid uuid;
BEGIN
  IF current_user = 'qirim_api' THEN
    uid := ops.approving_actor();
    IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') THEN
      RAISE EXCEPTION 'Сведения об источнике меняет только владелец' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_sources_owner_only BEFORE UPDATE ON src.sources
    FOR EACH ROW EXECUTE FUNCTION ops.sources_owner_only();

-- Соседние записи (±5) в режиме «Источник».
CREATE INDEX IF NOT EXISTS idx_source_entries_batch_ordinal ON src.source_entries(import_batch_id, ordinal);

-- ---------------------------------------------------------------- права API (0008)
GRANT UPDATE (author, year, publisher, license_note, redistribution_allowed, rights_status, notes,
              legal_updated_at, legal_updated_by) ON src.sources TO qirim_api;
