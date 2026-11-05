-- =========================================================
-- 0035 — смена пароля закрывает прочие входы (ревью безопасности этапа 7, шаг 1)
-- =========================================================
-- Пароль меняют и тогда, когда его узнал кто-то ещё: его вход не должен пережить смену.
-- auth.controller.ts changePassword отзывает все refresh-токены пользователя, кроме текущего входа,
-- с причиной 'password_changed'.
ALTER TABLE learn.refresh_tokens DROP CONSTRAINT refresh_tokens_revoked_reason_check;
ALTER TABLE learn.refresh_tokens ADD CONSTRAINT refresh_tokens_revoked_reason_check
    CHECK (revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'relogin', 'admin',
                              'role_changed', 'account_disabled', 'password_changed'));
