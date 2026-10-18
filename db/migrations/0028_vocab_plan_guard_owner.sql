-- =========================================================
-- 0028 — план словаря: снять утверждение может только владелец (ревью безопасности 2619747)
-- =========================================================
-- В 0026 не-владелец мог снять утверждение: явным переходом «утверждено» → «предложено» или правкой ступени /
-- значения утверждённого слова (барьер сам сбрасывал статус). Теперь любой выход из «утверждено» и правка
-- ступени, слова или значения у утверждённого — только владелец; у владельца такая правка возвращает слово
-- в «предложено» (утвердить заново). Тему и заметку утверждённого слова править можно всем, кто правит план.
CREATE OR REPLACE FUNCTION content.vocab_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  uid uuid;
  is_owner boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    IF NEW.status IS DISTINCT FROM 'approved'
       OR (NEW.tier, NEW.lemma, NEW.lexeme_id, NEW.sense_id) IS DISTINCT FROM (OLD.tier, OLD.lemma, OLD.lexeme_id, OLD.sense_id) THEN
      uid := ops.approving_actor();
      SELECT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') INTO is_owner;
      IF NOT is_owner THEN
        RAISE EXCEPTION 'Утверждённое слово программы меняет только владелец' USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NEW.status = 'approved' THEN           -- владелец поменял ступень или значение — утвердить заново
        NEW.status := 'proposed';
        NEW.decided_by := NULL;
        NEW.decided_at := NULL;
      END IF;
    END IF;
  END IF;
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    uid := ops.approving_actor();
    IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') THEN
      RAISE EXCEPTION 'Список ступени утверждает только владелец' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.decided_by IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'Утверждение записывается от имени того, кто утверждает' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
