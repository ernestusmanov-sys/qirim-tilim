-- =========================================================
-- 0012 — этап 3, шаг 3: расхождения по четырём правилам (docs/architecture/14-stage3-plan.md)
-- =========================================================
-- lang.conflicts есть с 0001, но его ничто не заполняло. Теперь расхождения находит API по
-- детерминированным правилам (решение 4 владельца, без AI) после каждого решения очереди, правки
-- слова и разрешения расхождения. Система только показывает расхождение — выбирает человек (ТЗ, раздел 6).
--
--   unattached   свидетельство источника не отнесено ни к одному значению при решении редактора
--   duplicate    один перевод в двух значениях слова
--   changed      перевод не совпадает ни с одним текстом источников (написан или изменён редактором)
--   label        источник даёт значению помету употребления (диал./уст./разг./прост.), которой у значения нет

ALTER TABLE lang.conflicts
    ADD COLUMN rule         text CHECK (rule IN ('unattached', 'duplicate', 'changed', 'label')),
    ADD COLUMN conflict_key text UNIQUE,              -- правило + предмет: повторный поиск не плодит дублей
    ADD COLUMN detail       jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN created_at   timestamptz NOT NULL DEFAULT now();

-- Решения. Варианты ТЗ (раздел 6) — primary/extra/accepted/archaic/dialect/needs_check; остальные — там,
-- где вариант ТЗ к правилу не подходит: rejected (не включать), keep_a/keep_b/keep_both (повтор),
-- add_label/keep_label (помета), gone (условие исчезло после правки — система ничего не выбирала).
ALTER TABLE lang.conflicts ADD CONSTRAINT conflicts_resolution_check CHECK (resolution IS NULL OR resolution IN (
    'primary', 'extra', 'accepted', 'archaic', 'dialect', 'needs_check',
    'rejected', 'keep_a', 'keep_b', 'keep_both', 'add_label', 'keep_label', 'gone'));
-- «Требует проверки» оставляет расхождение открытым; закрытое — всегда с решением.
ALTER TABLE lang.conflicts ADD CONSTRAINT conflicts_resolved_check
    CHECK (status = 'open' OR resolution IS NOT NULL AND resolution <> 'needs_check');

CREATE INDEX idx_conflicts_lexeme ON lang.conflicts(lexeme_id, status);
CREATE INDEX idx_conflicts_open_rule ON lang.conflicts(rule, created_at) WHERE status = 'open';
CREATE INDEX idx_attestations_sense ON lang.attestations(sense_id);
CREATE INDEX idx_attestations_translation ON lang.attestations(translation_id);

-- ---------------------------------------------------------------- права API (0008)
GRANT INSERT ON lang.conflicts, lang.conflict_candidates TO qirim_api;
GRANT UPDATE (status, resolution, resolution_note, resolved_by, resolved_at, detail) ON lang.conflicts TO qirim_api;
GRANT UPDATE (usage_label) ON lang.translations TO qirim_api;
