-- =========================================================
-- 0008 — права ролей qirim_api и qirim_ai (роли создаёт infra/db/roles.sql)
-- =========================================================
-- Закрывает обход барьера 0005, найденный проверкой безопасности: всё работало от владельца
-- схем, а владелец может выключить триггер (ALTER TABLE … DISABLE TRIGGER), переписать
-- функцию барьера и поменять себе роль в learn.users. Теперь API работает от qirim_api — не
-- владельца, — а будущий AI-сервис (qirim_ai) в словарь не пишет вовсе. Два независимых
-- барьера (CLAUDE.md, правило 3): права ролей БД + триггер 0005.
--
-- Записи — минимально необходимые, по коду apps/api (review.service.ts, auth/*). Новая запись
-- в API = новый GRANT в своей миграции; тест apps/api/test/roles.e2e.spec.ts гоняет API от
-- qirim_api, так что забытый GRANT виден сразу.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qirim_api')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qirim_ai') THEN
    RAISE EXCEPTION 'Нет ролей qirim_api / qirim_ai. Создайте их от суперпользователя: '
      'psql -U postgres -v api_password=… -v owner=% -f infra/db/roles.sql', current_user;
  END IF;
END $$;

-- ---------------------------------------------------------------- qirim_api: чтение
GRANT USAGE ON SCHEMA src, lang, content, learn, ops TO qirim_api;
GRANT SELECT ON ALL TABLES IN SCHEMA src, lang, content, learn, ops TO qirim_api;
GRANT SELECT ON public.schema_migrations TO qirim_api;                -- /health
-- Новые таблицы владельца — сразу читаемы; запись по-прежнему только явным GRANT.
ALTER DEFAULT PRIVILEGES IN SCHEMA src, lang, content, learn, ops GRANT SELECT ON TABLES TO qirim_api;

-- ---------------------------------------------------------------- qirim_api: запись
-- Решения редактора (review.service.ts): слово, варианты, значения, переводы, свидетельства.
GRANT INSERT ON lang.lexemes, lang.lexeme_variants, lang.senses, lang.translations, lang.attestations TO qirim_api;
-- «объединить» блокирует слово (SELECT … FOR UPDATE требует права UPDATE).
GRANT UPDATE (updated_at) ON lang.lexemes TO qirim_api;
GRANT INSERT ON ops.revisions, ops.admin_audit, src.review_decisions TO qirim_api;
GRANT UPDATE (status, updated_at) ON src.review_groups TO qirim_api;
GRANT UPDATE (resolution_status, resolved_lexeme_id, resolved_by, resolved_at) ON src.lexeme_candidates TO qirim_api;
-- Вход и токены (auth/*). learn.users — только чтение: роли сотрудникам меняет владелец.
GRANT INSERT ON learn.refresh_tokens TO qirim_api;
GRANT UPDATE (revoked_at, revoked_reason, replaced_by) ON learn.refresh_tokens TO qirim_api;
-- Одобрение предложений AI — через API, человеком (барьер 0005 проверяет актора и reviewed_by).
GRANT UPDATE (status, reviewed_by, reviewed_at) ON ops.ai_suggestions TO qirim_api;

-- ---------------------------------------------------------------- qirim_ai
GRANT USAGE ON SCHEMA src, lang, content, ops TO qirim_ai;
GRANT SELECT ON ALL TABLES IN SCHEMA src, lang, content TO qirim_ai;
ALTER DEFAULT PRIVILEGES IN SCHEMA src, lang, content GRANT SELECT ON TABLES TO qirim_ai;
-- Только предлагать: новая строка в ops.ai_suggestions, и только как «ожидает».
GRANT SELECT, INSERT (target_table, payload) ON ops.ai_suggestions TO qirim_ai;
-- learn.* (пользователи, токены, прогресс) qirim_ai не видит вовсе.
