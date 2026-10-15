-- =========================================================
-- Роли базы Qırım Tilim — запускается СУПЕРПОЛЬЗОВАТЕЛЕМ один раз на кластер
-- (роли общие для всех баз кластера: qirim_tilim, qirim_tilim_test, …). Права на таблицы
-- выдаёт миграция 0008 — её запускает владелец схем (qirim) обычным порядком.
--
--   psql -U postgres -v api_password='…' -v owner=qirim -f infra/db/roles.sql
--
-- Пароль qirim_api — только через переменную, в репозитории его нет. Повторный запуск
-- безопасен: роли не пересоздаются, пароль обновляется.
--
-- Зачем (05-security.md, «Роли базы»): барьер «AI не утверждает» не должен держаться на одной
-- роли-владельце. Владелец может выключить триггер и поменять роли сотрудников, а любой сеанс —
-- выставить app.actor_id. Поэтому:
--   qirim      — владелец схем: миграции, загрузка src.*, создание сотрудников. API так не работает.
--   qirim_api  — API во время работы: не владелец (не выключит триггер, не перепишет функцию
--                барьера), пишет только в нужные таблицы, роли сотрудников не меняет.
--   qirim_ai   — будущий AI-сервис: читает словарь, пишет только новые предложения в
--                ops.ai_suggestions. В lang.*/content.* не пишет вовсе — подделка app.actor_id
--                ему ничего не даёт. Пока без входа (NOLOGIN): самого сервиса ещё нет.
-- =========================================================

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE qirim_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qirim_api') \gexec

SELECT format('CREATE ROLE qirim_ai NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qirim_ai') \gexec

ALTER ROLE qirim_api PASSWORD :'api_password';

-- Владелец может «стать» этими ролями (SET ROLE) — для тестов прав, — но не наследует их права
-- и не наоборот: qirim_api и qirim_ai не получают ничего от владельца.
GRANT qirim_api TO :"owner" WITH INHERIT FALSE, SET TRUE;
GRANT qirim_ai TO :"owner" WITH INHERIT FALSE, SET TRUE;
