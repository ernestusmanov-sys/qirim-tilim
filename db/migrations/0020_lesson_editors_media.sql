-- =========================================================
-- 0020 — четыре глаза: автор файла медиа — составитель урока (ревью безопасности коммита eb1639c)
-- =========================================================
-- Подпись и сведения файла показываются в уроке (блоки «изображение», «видео», «аудио»), но
-- content.lesson_editors (0018) не видела правок content.media: загрузивший или правивший файл мог
-- сам «проверить» урок с ним. Теперь составители урока — ещё и правившие файлы, на которые ссылаются
-- его блоки медиа. Остальное — как в 0018.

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
  )
  SELECT DISTINCT r.actor_id FROM ops.revisions r
  WHERE r.actor_id IS NOT NULL
    AND (
      (r.entity_table = 'content.lessons' AND r.entity_id IN (SELECT id FROM chain))
      OR (r.entity_table = 'content.lesson_blocks'
          AND (r.entity_id IN (SELECT id FROM content.lesson_blocks WHERE lesson_id IN (SELECT id FROM chain))
               OR coalesce(r.new_value, r.old_value)->>'lesson_id' IN (SELECT id::text FROM chain)))
      OR (r.entity_table = 'content.grammar_topics' AND r.entity_id IN (SELECT id FROM topics))
      OR (r.entity_table = 'content.media' AND r.entity_id IN (SELECT id FROM media))
    )
    AND EXISTS (
      SELECT 1 FROM jsonb_object_keys(coalesce(r.new_value, r.old_value, '{}'::jsonb)) k
      WHERE k NOT IN ('status', 'order', 'topic_id', 'is_hidden', 'updated_by', 'updated_at')
    )
$$;
