-- =========================================================
-- 0030 — барьер 0011 на таблицах без столбца id
-- =========================================================
-- Смысл барьера не меняется. Исправлено: проверки «четыре глаза» обращались к NEW.id в одном
-- выражении с проверкой имени таблицы, а PL/pgSQL не обязан вычислять AND по порядку — на
-- lang.lexeme_relations (составной ключ, столбца id нет) утверждение падало с ошибкой 42703.
-- Нашлось тестом «утвердить импорт источника целиком» (0029). Проверки слова — во вложенном IF.
CREATE OR REPLACE FUNCTION ops.block_unapproved_actor() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE uid uuid;
BEGIN
  IF NEW.review_status IN ('verified', 'approved')
     OR (TG_OP = 'UPDATE' AND OLD.review_status IN ('verified', 'approved')) THEN
    uid := ops.approving_actor();
    IF NEW.review_status = 'approved' AND (TG_OP = 'INSERT' OR OLD.review_status IS DISTINCT FROM 'approved')
       AND NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') THEN
      RAISE EXCEPTION 'Утверждает только владелец' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_TABLE_SCHEMA = 'lang' AND TG_TABLE_NAME = 'lexemes' THEN
      IF NEW.review_status = 'approved' AND TG_OP = 'UPDATE' AND OLD.review_status IS DISTINCT FROM 'approved'
         AND (SELECT ra.actor_id FROM lang.review_actions ra
              WHERE ra.lexeme_id = NEW.id AND ra.action = 'verify' ORDER BY ra.created_at DESC LIMIT 1) = uid THEN
        RAISE EXCEPTION 'Утверждает не тот, кто проверял (четыре глаза)' USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NEW.review_status = 'verified' AND (TG_OP = 'INSERT' OR OLD.review_status IS DISTINCT FROM 'verified') THEN
        IF EXISTS (SELECT 1 FROM src.review_decisions d
                   WHERE NEW.id = ANY(d.lexeme_ids) AND d.decided_by = uid AND d.action IN ('create', 'merge')) THEN
          RAISE EXCEPTION 'Слово проверяет не тот, кто принимал по нему решение (четыре глаза)'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF EXISTS (SELECT 1 FROM lang.review_actions ra
                   WHERE ra.lexeme_id = NEW.id AND ra.actor_id = uid AND ra.action = 'edit') THEN
          RAISE EXCEPTION 'Слово проверяет не тот, кто его правил (четыре глаза)'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
