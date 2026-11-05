-- =========================================================
-- 0034 — раздел «Пользователи» в админке (этап 7, шаг 1; 22-stage7-users-plan.md)
-- =========================================================
-- Решения владельца 2026-11-05 (09-owner-decisions.md): сотрудниками управляет только владелец;
-- учеников блокируют и сбрасывают им пароль владелец и поддержка; удаляет ученика только владелец.
--
-- Раньше API (qirim_api) не мог тронуть сотрудника вовсе (0023). Теперь может — но только когда
-- действие совершает владелец: это проверяет база по app.actor_id (DbService.tx), а не API. Взлом
-- API без входа владельца по-прежнему не даёт поднять себе роль.
-- Действия над аккаунтами пишутся в ops.admin_audit (target_table = 'learn.users').

ALTER TABLE learn.users
    ADD COLUMN disabled_at          timestamptz,
    ADD COLUMN disabled_by          uuid REFERENCES learn.users(id) ON DELETE SET NULL,
    ADD COLUMN disabled_reason      text CHECK (length(disabled_reason) <= 300),
    -- Временный пароль из админки: пока он не сменён, вход пускает только к смене пароля.
    ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION learn.api_learners_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor    uuid;
  is_owner boolean := false;
BEGIN
  IF current_user <> 'qirim_api' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  BEGIN
    actor := nullif(current_setting('app.actor_id', true), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    actor := NULL;
  END;
  IF actor IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM learn.users WHERE id = actor AND role = 'owner' AND disabled_at IS NULL
                     AND password_hash IS NOT NULL) INTO is_owner;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role <> 'learner' AND NOT is_owner THEN
      RAISE EXCEPTION 'Сотрудника создаёт только владелец' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role <> 'learner' THEN
      RAISE EXCEPTION 'Сотрудника не удаляют — его блокируют' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT is_owner THEN
      RAISE EXCEPTION 'Роль меняет только владелец' USING ERRCODE = '42501';
    END IF;
    IF OLD.role = 'learner' OR NEW.role = 'learner' THEN
      RAISE EXCEPTION 'Ученик и сотрудник — разные аккаунты: роль ученика не меняется' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF OLD.role <> 'learner' AND NOT is_owner THEN
    -- Сотрудник без владельца: только сам себе пароль (смена временного пароля).
    IF actor IS DISTINCT FROM OLD.id
       OR (NEW.email, NEW.display_name, NEW.disabled_at, NEW.disabled_by, NEW.disabled_reason)
          IS DISTINCT FROM (OLD.email, OLD.display_name, OLD.disabled_at, OLD.disabled_by, OLD.disabled_reason)
       OR (NEW.must_change_password AND NOT OLD.must_change_password) THEN
      RAISE EXCEPTION 'Сотрудника меняет только владелец' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF actor = OLD.id AND OLD.role <> 'learner'
     AND (NEW.role IS DISTINCT FROM OLD.role OR NEW.disabled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Себе роль не меняют и себя не блокируют' USING ERRCODE = '42501';
  END IF;

  -- Последний действующий владелец остаётся: иначе управлять станет некому.
  IF OLD.role = 'owner' AND (NEW.role <> 'owner' OR NEW.disabled_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM learn.users WHERE role = 'owner' AND disabled_at IS NULL AND id <> OLD.id) THEN
    RAISE EXCEPTION 'Это последний владелец — его нельзя понизить или заблокировать' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- Права API: прежние (почта, хеш, имя) + управление аккаунтом. Что кому можно — решает триггер выше.
GRANT INSERT (role, must_change_password) ON learn.users TO qirim_api;
GRANT UPDATE (role, password_hash, must_change_password, disabled_at, disabled_by, disabled_reason) ON learn.users TO qirim_api;
