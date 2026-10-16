-- =========================================================
-- 0022 — этап 5, шаг 1: упражнения (docs/architecture/17-stage5-plan.md; разделы 18–20 ТЗ)
-- =========================================================
-- Упражнение — отдельный объект (раздел 18), принадлежит уроку: проверяется и публикуется вместе с
-- ним. Содержимое — config (jsonb) по схеме своего типа, её проверяет API
-- (apps/api/src/exercises/types.ts); schema_version — версия этой схемы. Ответы, которые считаются
-- правильными (основной / допустимые / дополнительные / недопустимые, раздел 20), лежат в config: их
-- определяет автор (раздел 19), а для словарных упражнений они собираются из lang.translations.
-- content.answer_rules (0001) не используется: правила должны жить там же, где упражнение, — в его
-- истории правок и в релизе.

ALTER TABLE content.exercises
    ADD COLUMN lesson_id      uuid REFERENCES content.lessons(id),
    ADD COLUMN title          text NOT NULL DEFAULT '',
    ADD COLUMN schema_version int  NOT NULL DEFAULT 1,
    ADD COLUMN created_by     uuid REFERENCES learn.users(id),
    ADD COLUMN updated_by     uuid REFERENCES learn.users(id),
    ADD COLUMN created_at     timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN updated_at     timestamptz NOT NULL DEFAULT now(),
    ADD CONSTRAINT exercises_type_check CHECK (exercise_type IN (
        'choose_translation', 'choose_word', 'match', 'type_answer', 'assemble', 'find_error',
        'choose_form', 'transform', 'fill_blanks', 'reading_question', 'translate', 'free_response'));
CREATE INDEX idx_exercises_lesson ON content.exercises(lesson_id);

-- Составители урока (0020) — ещё и правившие его упражнения: их крымскотатарский текст (формы,
-- предложения, принимаемые ответы) проверяет не тот, кто его писал (четыре глаза).
CREATE OR REPLACE FUNCTION content.lesson_editors(p_lesson uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE chain(id) AS (
    SELECT p_lesson
    UNION
    SELECT ls.copied_from FROM content.lessons ls JOIN chain c ON ls.id = c.id WHERE ls.copied_from IS NOT NULL
  ),
  topics AS (
    SELECT DISTINCT (b.props->>'grammar_topic_id')::uuid AS id FROM content.lesson_blocks b
    WHERE b.lesson_id = p_lesson AND b.block_type = 'rule' AND b.props->>'grammar_topic_id' ~* '^[0-9a-f-]{36}$'
  ),
  media AS (
    SELECT DISTINCT (b.props->>'media_id')::uuid AS id FROM content.lesson_blocks b
    WHERE b.lesson_id = p_lesson AND b.block_type IN ('image', 'video', 'audio') AND b.props->>'media_id' ~* '^[0-9a-f-]{36}$'
    UNION
    SELECT DISTINCT (e.config->>'media_id')::uuid FROM content.exercises e
    WHERE e.lesson_id = p_lesson AND e.config->>'media_id' ~* '^[0-9a-f-]{36}$'
  )
  SELECT DISTINCT r.actor_id FROM ops.revisions r
  WHERE r.actor_id IS NOT NULL
    AND (
      (r.entity_table = 'content.lessons' AND r.entity_id IN (SELECT id FROM chain))
      OR (r.entity_table = 'content.lesson_blocks'
          AND (r.entity_id IN (SELECT id FROM content.lesson_blocks WHERE lesson_id IN (SELECT id FROM chain))
               OR coalesce(r.new_value, r.old_value)->>'lesson_id' IN (SELECT id::text FROM chain)))
      OR (r.entity_table = 'content.exercises'
          AND (r.entity_id IN (SELECT id FROM content.exercises WHERE lesson_id IN (SELECT id FROM chain))
               OR coalesce(r.new_value, r.old_value)->>'lesson_id' IN (SELECT id::text FROM chain)))
      OR (r.entity_table = 'content.grammar_topics' AND r.entity_id IN (SELECT id FROM topics))
      OR (r.entity_table = 'content.media' AND r.entity_id IN (SELECT id FROM media))
    )
    AND EXISTS (
      SELECT 1 FROM jsonb_object_keys(coalesce(r.new_value, r.old_value, '{}'::jsonb)) k
      WHERE k NOT IN ('status', 'order', 'topic_id', 'is_hidden', 'updated_by', 'updated_at')
    )
$$;

-- ---------------------------------------------------------------- права API (0008)
GRANT INSERT, UPDATE, DELETE ON content.exercises TO qirim_api;
