-- =========================================================
-- 0010 — этап 3, шаг 1б: правка слова редактором (docs/architecture/14-stage3-plan.md)
-- =========================================================
-- Правка — тоже действие журнала проверки; после неё слово снова ждёт проверяющего
-- («импортировано»). Четыре глаза: слово не проверяет тот, кто его правил (как и тот, кто
-- создал его в очереди).

ALTER TABLE lang.review_actions DROP CONSTRAINT review_actions_action_check;
ALTER TABLE lang.review_actions ADD CONSTRAINT review_actions_action_check
    CHECK (action IN ('verify', 'return', 'approve', 'edit'));

-- ---------------------------------------------------------------- барьер: уточнение 0009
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
    IF TG_TABLE_SCHEMA = 'lang' AND TG_TABLE_NAME = 'lexemes'
       AND NEW.review_status = 'verified' AND (TG_OP = 'INSERT' OR OLD.review_status IS DISTINCT FROM 'verified') THEN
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
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- права API (0008)
-- Правка: тексты, пометы, порядок значений, варианты; объединение значений переносит свидетельства.
GRANT UPDATE (sense_order, government_ru, labels_raw) ON lang.senses TO qirim_api;
GRANT UPDATE (sense_id, text, kind) ON lang.translations TO qirim_api;
GRANT UPDATE (text, variant_kind) ON lang.lexeme_variants TO qirim_api;
GRANT UPDATE (lexeme_id, sense_id, translation_id, variant_id) ON lang.attestations TO qirim_api;
GRANT DELETE ON lang.senses, lang.translations, lang.lexeme_variants TO qirim_api;
