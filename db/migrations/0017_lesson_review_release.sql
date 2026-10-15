-- =========================================================
-- 0017 — этап 4, шаг 4: проверка урока и публикация курса (docs/architecture/15-stage4-plan.md)
-- =========================================================
-- Решения владельца 2026-10-15: крымскотатарский текст уроков проверяется, как слова, — автор →
-- проверяющий (не автор) → публикация; публикует только владелец; в релиз входят только проверенные
-- уроки, все слова которых утверждены. Релиз — неизменяемый снимок курса (content.releases, 0001).

-- ---------------------------------------------------------------- журнал проверки урока
CREATE TABLE content.lesson_reviews (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lesson_id   uuid NOT NULL REFERENCES content.lessons(id),
    action      text NOT NULL CHECK (action IN ('submit', 'approve', 'return')),
    note        text,
    actor_id    uuid NOT NULL REFERENCES learn.users(id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (action <> 'return' OR length(trim(coalesce(note, ''))) > 0)   -- вернуть — только с комментарием
);
CREATE INDEX idx_lesson_reviews_lesson ON content.lesson_reviews(lesson_id, created_at);

-- Кто правил содержимое урока: название, цель, блоки. Перенос, порядок, «скрыт» и смена статуса —
-- не правка содержимого (их делают и проверяющий, и составитель курса).
CREATE OR REPLACE FUNCTION content.lesson_editors(p_lesson uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT r.actor_id FROM ops.revisions r
  WHERE r.actor_id IS NOT NULL
    AND (
      (r.entity_table = 'content.lessons' AND r.entity_id = p_lesson)
      OR (r.entity_table = 'content.lesson_blocks'
          AND (r.entity_id IN (SELECT id FROM content.lesson_blocks WHERE lesson_id = p_lesson)
               OR coalesce(r.new_value, r.old_value)->>'lesson_id' = p_lesson::text))
    )
    AND EXISTS (
      SELECT 1 FROM jsonb_object_keys(coalesce(r.new_value, r.old_value, '{}'::jsonb)) k
      WHERE k NOT IN ('status', 'order', 'topic_id', 'is_hidden', 'updated_by', 'updated_at')
    )
$$;

-- ---------------------------------------------------------------- барьер: «проверено» у урока
-- Ставит только человек с ролью проверяющего или владельца, и не тот, кто правил содержимое урока.
CREATE OR REPLACE FUNCTION content.lesson_review_barrier() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE uid uuid;
BEGIN
  IF NEW.status = 'reviewed' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'reviewed') THEN
    uid := ops.approving_actor();
    IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role IN ('owner', 'reviewer')) THEN
      RAISE EXCEPTION 'Урок проверяет проверяющий или владелец' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF uid IN (SELECT content.lesson_editors(NEW.id)) THEN
      RAISE EXCEPTION 'Урок проверяет не тот, кто его составлял (четыре глаза)' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_lesson_review_barrier BEFORE INSERT OR UPDATE OF status ON content.lessons
    FOR EACH ROW EXECUTE FUNCTION content.lesson_review_barrier();

-- ---------------------------------------------------------------- релизы
ALTER TABLE content.releases
    ADD COLUMN note    text,                          -- «что нового» для ученика
    ADD COLUMN summary jsonb NOT NULL DEFAULT '{}',   -- сколько уроков, что добавлено / изменено / убрано
    ADD COLUMN lesson_hashes jsonb NOT NULL DEFAULT '{}',   -- урок → хэш его содержимого (разница со следующим)
    ADD CONSTRAINT releases_published_by_fkey FOREIGN KEY (published_by) REFERENCES learn.users(id);

-- Публикует только владелец; релиз неизменяем — ни правки, ни удаления.
CREATE OR REPLACE FUNCTION content.release_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE uid uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Релиз неизменяем — ошибки исправляются правкой урока и новым релизом'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  uid := ops.approving_actor();
  IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') THEN
    RAISE EXCEPTION 'Публикует только владелец' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.published_by IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'Релиз публикуется от имени того, кто его публикует' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_release_guard BEFORE INSERT OR UPDATE OR DELETE ON content.releases
    FOR EACH ROW EXECUTE FUNCTION content.release_guard();

-- ---------------------------------------------------------------- права API (0008)
GRANT INSERT ON content.lesson_reviews TO qirim_api;
GRANT INSERT ON content.releases TO qirim_api;
GRANT EXECUTE ON FUNCTION content.lesson_editors(uuid) TO qirim_api;
