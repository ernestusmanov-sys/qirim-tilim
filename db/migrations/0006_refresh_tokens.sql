-- =========================================================
-- 0006 — refresh-токены (05-security.md, «Аутентификация»)
-- =========================================================
-- Непрозрачный токен, в базе — только его sha256 (токен — 32 случайных байта, медленный хеш не
-- нужен). Каждое обновление ротирует токен: старый получает revoked_at и replaced_by, новый
-- наследует family_id. Предъявили уже заменённый токен — значит, его украли и кто-то из двоих
-- пользуется копией: отзываем всю семью (все токены этого входа).
--
-- Отличие от наброска в 05-security.md: вместо UNIQUE (user_id, device_id) — частичный
-- уникальный индекс по НЕотозванным, иначе ротация не могла бы хранить историю замен.

CREATE TABLE learn.refresh_tokens (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL CHECK (length(device_id) BETWEEN 1 AND 100),
    family_id       uuid NOT NULL,                 -- один вход = одна семья ротаций
    token_hash      text NOT NULL UNIQUE,          -- sha256(token), hex; сам токен не хранится
    issued_at       timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,
    revoked_at      timestamptz,
    revoked_reason  text CHECK (revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'relogin', 'admin')),
    replaced_by     uuid REFERENCES learn.refresh_tokens(id)
);

-- Одно действующее устройство — один токен (новый вход с того же устройства отзывает прежний).
CREATE UNIQUE INDEX uq_refresh_tokens_active_device ON learn.refresh_tokens(user_id, device_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_tokens_family ON learn.refresh_tokens(family_id);
CREATE INDEX idx_refresh_tokens_user ON learn.refresh_tokens(user_id) WHERE revoked_at IS NULL;
