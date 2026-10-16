-- =========================================================
-- 0018 — четыре глаза на проверке урока: кто «составлял» урок (ревью безопасности коммита fc4ec8e)
-- =========================================================
-- В 0017 content.lesson_editors видела только правки самого урока и его блоков. Два обхода:
--   1. копия урока: блоки копируются вместе с текстом, но правки исходного урока к копии не
--      относились — автор исходника мог сам «проверить» копию своего же текста;
--   2. тема грамматики: блок «правило» показывает статью справочника целиком, но её автор не
--      считался составителем урока — мог проверить урок со своей статьёй.
-- Теперь составители урока — правившие его самого, его блоки, все уроки, с которых он скопирован
-- (по цепочке copied_from), и темы грамматики, на которые ссылаются его блоки «правило».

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
  )
  SELECT DISTINCT r.actor_id FROM ops.revisions r
  WHERE r.actor_id IS NOT NULL
    AND (
      (r.entity_table = 'content.lessons' AND r.entity_id IN (SELECT id FROM chain))
      OR (r.entity_table = 'content.lesson_blocks'
          AND (r.entity_id IN (SELECT id FROM content.lesson_blocks WHERE lesson_id IN (SELECT id FROM chain))
               OR coalesce(r.new_value, r.old_value)->>'lesson_id' IN (SELECT id::text FROM chain)))
      OR (r.entity_table = 'content.grammar_topics' AND r.entity_id IN (SELECT id FROM topics))
    )
    AND EXISTS (
      SELECT 1 FROM jsonb_object_keys(coalesce(r.new_value, r.old_value, '{}'::jsonb)) k
      WHERE k NOT IN ('status', 'order', 'topic_id', 'is_hidden', 'updated_by', 'updated_at')
    )
$$;
