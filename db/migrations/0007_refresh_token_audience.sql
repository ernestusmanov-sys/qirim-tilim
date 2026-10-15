-- =========================================================
-- 0007 — аудитория refresh-токена и причины отзыва
-- =========================================================
-- Проверка безопасности коммита с refresh-токенами (0006): обновление не повторяло проверки
-- входа. Вход сотрудника пускает только роль сотрудника и аккаунт с паролем, а обновление
-- через тело запроса роль не проверяло вовсе, заблокированный аккаунт — ни через какой канал.
-- Теперь токен помнит, каким входом выдан (audience), и каждое обновление повторяет проверки
-- этого входа (apps/api/src/auth/tokens.service.ts). Не прошёл — отзывается весь вход.

ALTER TABLE learn.refresh_tokens
    ADD COLUMN audience text NOT NULL DEFAULT 'staff' CHECK (audience IN ('staff', 'learner'));
-- Существующие токены выданы только входом сотрудника (входа ученика ещё нет) — 'staff' верно.
ALTER TABLE learn.refresh_tokens ALTER COLUMN audience DROP DEFAULT;

ALTER TABLE learn.refresh_tokens DROP CONSTRAINT refresh_tokens_revoked_reason_check;
ALTER TABLE learn.refresh_tokens ADD CONSTRAINT refresh_tokens_revoked_reason_check
    CHECK (revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'relogin', 'admin',
                              'role_changed', 'account_disabled'));
