-- =========================================================
-- 0015 — этап 4, шаг 1: дерево курса (docs/architecture/15-stage4-plan.md)
-- =========================================================
-- Курс → уровень → раздел → тема → урок (раздел 16 ТЗ) есть с 0001, но без статусов, истории и
-- целей. Решения владельца 2026-10-15: один курс «Крымскотатарский язык для русскоговорящих»,
-- в MVP уровни A0 и A1; уроки по шкале CEFR — у темы ситуация общения, у урока цель «Могу…».
-- Публикуется весь курс снимком (content.releases, шаг 4), поэтому у урока нет is_published:
-- статус урока — черновик / на проверке / проверено; «скрыт» — не войдёт в релиз.

ALTER TABLE content.courses
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE content.levels
    ADD COLUMN title text,
    ADD CONSTRAINT levels_course_code_key UNIQUE (course_id, code);

ALTER TABLE content.sections
    ADD COLUMN created_by uuid REFERENCES learn.users(id),
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE content.topics
    ADD COLUMN goal       text,                     -- ситуация общения / дескриптор CEFR
    ADD COLUMN created_by uuid REFERENCES learn.users(id),
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE content.lessons DROP COLUMN is_published;
ALTER TABLE content.lessons
    ADD COLUMN goal        text,                    -- «Могу …» (CEFR)
    ADD COLUMN status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'reviewed')),
    ADD COLUMN is_hidden   boolean NOT NULL DEFAULT false,
    ADD COLUMN copied_from uuid REFERENCES content.lessons(id),
    ADD COLUMN created_by  uuid REFERENCES learn.users(id),
    ADD COLUMN updated_by  uuid REFERENCES learn.users(id),
    ADD COLUMN created_at  timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at  timestamptz NOT NULL DEFAULT now();

CREATE INDEX idx_levels_course ON content.levels(course_id, "order");
CREATE INDEX idx_sections_level ON content.sections(level_id, "order");
CREATE INDEX idx_topics_section ON content.topics(section_id, "order");
CREATE INDEX idx_lessons_topic ON content.lessons(topic_id, "order");
CREATE INDEX idx_lesson_blocks_lesson ON content.lesson_blocks(lesson_id, "order");

-- Курс и уровни MVP (решение владельца 2). Разделы, темы и уроки создают люди в админке.
INSERT INTO content.courses(title, description)
SELECT 'Крымскотатарский язык для русскоговорящих', 'Курс по шкале CEFR; интерфейс на русском.'
 WHERE NOT EXISTS (SELECT 1 FROM content.courses);
INSERT INTO content.levels(course_id, code, title, "order")
SELECT c.id, v.code, v.title, v.ord FROM content.courses c
 CROSS JOIN (VALUES ('A0', 'Первые шаги', 1), ('A1', 'Начальный', 2)) AS v(code, title, ord)
 WHERE c.title = 'Крымскотатарский язык для русскоговорящих'
ON CONFLICT (course_id, code) DO NOTHING;

-- ---------------------------------------------------------------- права API (0008)
GRANT UPDATE (title, description, updated_at) ON content.courses TO qirim_api;
GRANT UPDATE (title) ON content.levels TO qirim_api;
GRANT INSERT, UPDATE, DELETE ON content.sections, content.topics TO qirim_api;
GRANT INSERT, UPDATE ON content.lessons TO qirim_api;
GRANT INSERT ON content.lesson_blocks TO qirim_api;    -- копия урока копирует его блоки
