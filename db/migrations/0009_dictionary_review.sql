-- =========================================================
-- 0009 — этап 3, шаг 1: проверка и утверждение слов (docs/architecture/14-stage3-plan.md)
-- =========================================================
-- Решения владельца 2026-10-15 (09-owner-decisions.md): «проверено» ставит проверяющий,
-- «утверждено» — только владелец; проверяющий не проверяет слово, по которому сам принимал
-- решение в очереди (четыре глаза); проверка — слово целиком, вернуть можно отдельные значения.

-- ---------------------------------------------------------------- журнал проверки
CREATE TABLE lang.review_actions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lexeme_id       uuid NOT NULL REFERENCES lang.lexemes(id),
    action          text NOT NULL CHECK (action IN ('verify', 'return', 'approve')),
    sense_ids       uuid[],                        -- «вернуть» только эти значения; NULL — всё слово
    note            text,
    in_batch        boolean NOT NULL DEFAULT false,
    actor_id        uuid NOT NULL REFERENCES learn.users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (action <> 'return' OR length(trim(coalesce(note, ''))) > 0)   -- вернуть — только с комментарием
);
CREATE INDEX idx_review_actions_lexeme ON lang.review_actions(lexeme_id, created_at);
CREATE INDEX idx_review_actions_actor ON lang.review_actions(actor_id, created_at);

-- Поиск по статусу в «Словаре».
CREATE INDEX idx_lexemes_status ON lang.lexemes(review_status, lemma_cyrillic);

-- ---------------------------------------------------------------- барьер: уточнение 0005
-- Было: verified/approved — любой owner/editor/reviewer. Стало:
--   * перевести в approved (из любого другого статуса) — только владелец;
--   * перевести слово (lang.lexemes) в verified — не тот, кто принимал по нему решение в очереди;
--   * остальное (verified у значений и переводов, правка уже проверенного) — как раньше.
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
       AND NEW.review_status = 'verified' AND (TG_OP = 'INSERT' OR OLD.review_status IS DISTINCT FROM 'verified')
       AND EXISTS (SELECT 1 FROM src.review_decisions d
                   WHERE NEW.id = ANY(d.lexeme_ids) AND d.decided_by = uid AND d.action IN ('create', 'merge')) THEN
      RAISE EXCEPTION 'Слово проверяет не тот, кто принимал по нему решение (четыре глаза)'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- права API (0008)
GRANT INSERT ON lang.review_actions TO qirim_api;
GRANT UPDATE (review_status, updated_at) ON lang.lexemes TO qirim_api;
GRANT UPDATE (review_status) ON lang.senses, lang.translations, lang.lexeme_variants TO qirim_api;
