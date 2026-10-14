-- =========================================================
-- 0005 — барьер «AI не утверждает языковые данные» на уровне БД
-- =========================================================
-- CLAUDE.md, правило 3 (разделы 7, 27, 42, 54 ТЗ): минимум два независимых барьера —
-- права API и ограничение в БД. Первый — роли API (REVIEW_DECIDE, 05-security.md).
-- Это второй: даже запрос в обход API не утвердит строку.
--
-- Набросок из 0001 запрещал утверждение, только когда явно стоит app.actor_type = 'ai',
-- то есть пропускал любой процесс, который настройку просто не выставил. Здесь наоборот:
-- запрещено всё, что не разрешено явно.
--
-- Правило: строку со статусом verified/approved (вставить, перевести в этот статус ИЛИ
-- изменить уже утверждённую — иначе AI подменил бы текст утверждённого слова) может записать
-- только транзакция, в которой
--   app.actor_type = 'human'  и  app.actor_id = id сотрудника с ролью owner / editor / reviewer.
-- apps/api выставляет обе настройки в DbService.tx (SET LOCAL через set_config(..., true)).
-- Статусы draft / imported / needs_review / ai_generated барьер не трогает.

CREATE OR REPLACE FUNCTION ops.approving_actor() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE
  kind  text := current_setting('app.actor_type', true);
  actor text := current_setting('app.actor_id', true);
  uid   uuid;
BEGIN
  IF kind IS DISTINCT FROM 'human' THEN
    RAISE EXCEPTION 'Утвердить языковые данные может только человек (app.actor_type = %)', coalesce(kind, 'не задан')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF actor IS NULL OR actor !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Не указан сотрудник, утверждающий данные (app.actor_id)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  uid := actor::uuid;
  IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role IN ('owner', 'editor', 'reviewer')) THEN
    RAISE EXCEPTION 'Сотрудник % не может утверждать языковые данные', uid
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN uid;
END $$;

CREATE OR REPLACE FUNCTION ops.block_unapproved_actor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.review_status IN ('verified', 'approved')
     OR (TG_OP = 'UPDATE' AND OLD.review_status IN ('verified', 'approved')) THEN
    PERFORM ops.approving_actor();
  END IF;
  RETURN NEW;
END $$;

-- Вешаем на каждую таблицу lang.* и content.* со столбцом review_status — и на будущие:
-- тест apps/api/test/barrier.e2e.spec.ts проверяет, что ни одна такая таблица не осталась без него.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.table_schema, c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
    WHERE c.column_name = 'review_status' AND c.table_schema IN ('lang', 'content') AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_ai_barrier ON %I.%I', t.table_schema, t.table_name);
    EXECUTE format('CREATE TRIGGER trg_ai_barrier BEFORE INSERT OR UPDATE ON %I.%I
                    FOR EACH ROW EXECUTE FUNCTION ops.block_unapproved_actor()', t.table_schema, t.table_name);
  END LOOP;
END $$;

-- Предложения AI (ops.ai_suggestions): одобрить может только тот же сотрудник, и он же
-- записывается в reviewed_by — одобрение «от чужого имени» не пройдёт.
CREATE OR REPLACE FUNCTION ops.block_unapproved_suggestion() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE uid uuid;
BEGIN
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    uid := ops.approving_actor();
    IF NEW.reviewed_by IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'reviewed_by должен совпадать с утверждающим сотрудником'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_ai_barrier BEFORE INSERT OR UPDATE ON ops.ai_suggestions
  FOR EACH ROW EXECUTE FUNCTION ops.block_unapproved_suggestion();
