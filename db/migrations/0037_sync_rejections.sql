-- =========================================================
-- 0037 — отклонённые сервером события ученика сохраняются (решение владельца 2026-11-07)
-- =========================================================
-- Телефон удаляет событие, которое /sync/push отклонил: повторять его бесполезно. Но так ошибка не видна
-- никому. Две ошибки прожили незамеченными: с 0.3.0 отклонялись все ответы (0036), а телефон с релизом
-- удалённого стенда терял весь прогресс (unknown_release). Теперь сервер записывает каждое отклонённое
-- событие с причиной, а админка показывает их в карточке ученика.
CREATE TABLE learn.sync_rejections (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    app_version     text,
    client_event_id text,                 -- как прислал телефон; может быть кривым, поэтому не uuid
    kind            text,
    reason          text NOT NULL,
    event           jsonb                 -- событие целиком (запрос /sync/push ограничен по размеру)
);
CREATE INDEX idx_sync_rejections_user ON learn.sync_rejections(user_id, received_at DESC);
CREATE INDEX idx_sync_rejections_time ON learn.sync_rejections(received_at DESC);

GRANT INSERT ON learn.sync_rejections TO qirim_api;
