-- =========================================================
-- 0016 — этап 4, шаг 2: конструктор урока (docs/architecture/15-stage4-plan.md)
-- =========================================================
-- Блоки урока есть с 0001 (block_type, "order", schema_version, props). Здесь — допустимые типы,
-- авторство и время правок, справочник грамматики для блока «правило». Содержимое props
-- проверяет API по схеме своего типа (apps/api/src/lessons/blocks.ts); schema_version — версия этой
-- схемы, чтобы позже добавить поле (например, латиницу — решение владельца 9) без переделки уроков.

ALTER TABLE content.lesson_blocks
    ADD CONSTRAINT lesson_blocks_type_check CHECK (block_type IN (
        'text', 'rule', 'word_card', 'example', 'table', 'dialogue', 'reading',
        'image', 'audio', 'video', 'exercise', 'test', 'review')),
    ADD COLUMN created_by uuid REFERENCES learn.users(id),
    ADD COLUMN updated_by uuid REFERENCES learn.users(id),
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- Справочник грамматики (решение владельца 10): статья — заголовок, объяснение, примеры.
-- Блок «правило» ссылается на тему; статью пишет автор, проверяет проверяющий (шаг 4).
ALTER TABLE content.grammar_topics
    ADD COLUMN examples   jsonb NOT NULL DEFAULT '[]',     -- [{kt, ru}] — как в блоке «примеры»
    ADD COLUMN created_by uuid REFERENCES learn.users(id),
    ADD COLUMN updated_by uuid REFERENCES learn.users(id),
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- ---------------------------------------------------------------- права API (0008)
GRANT UPDATE, DELETE ON content.lesson_blocks TO qirim_api;
GRANT INSERT, UPDATE ON content.grammar_topics TO qirim_api;
GRANT UPDATE (status, updated_by, updated_at) ON content.lessons TO qirim_api;
