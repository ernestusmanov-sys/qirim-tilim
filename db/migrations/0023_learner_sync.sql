-- =========================================================
-- 0023 — этап 6, шаг 2: ученик, устройства, события синхронизации
-- (docs/architecture/18-stage6-plan.md; 04-offline-sync.md; разделы 21, 35–37, 50 ТЗ)
-- =========================================================
-- Истина о занятиях ученика — неизменяемые события с устройства (ответы, прогресс урока, избранное,
-- «учить», настройки), у каждого — client_event_id (ключ идемпотентности) и клиентское время.
-- Состояние (SRS, прогресс, настройки, избранное) — производное: его пересчитывает API из событий
-- (packages/srs), устройство его не пишет. XP и серия не хранятся вовсе — выводятся из тех же
-- событий тем же кодом, что в приложении, поэтому XP с двух устройств не задваивается.
-- Таблицы learn.* из 0001 до этого этапа были пусты и не использовались — их можно менять.

-- ---------------------------------------------------------------- 1. ученик
-- Регистрация (решение 7: аккаунты ученика и сотрудника разделены). Два барьера: API может
-- вставить только почту, хеш и имя — роль остаётся по умолчанию 'learner'; и триггер не даёт API
-- создать, изменить или удалить не-ученика, даже если права когда-нибудь расширят.
GRANT INSERT (email, password_hash, display_name) ON learn.users TO qirim_api;
GRANT UPDATE (display_name) ON learn.users TO qirim_api;
GRANT DELETE ON learn.users TO qirim_api;

CREATE FUNCTION learn.api_learners_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'qirim_api' THEN
    IF TG_OP = 'INSERT' AND NEW.role <> 'learner' THEN
      RAISE EXCEPTION 'API создаёт только учеников' USING ERRCODE = '42501';
    ELSIF TG_OP IN ('UPDATE', 'DELETE') AND OLD.role <> 'learner' THEN
      RAISE EXCEPTION 'API меняет и удаляет только учеников' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND NEW.role <> OLD.role THEN
      RAISE EXCEPTION 'API не меняет роль' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER trg_users_api_learners_only BEFORE INSERT OR UPDATE OR DELETE ON learn.users
    FOR EACH ROW EXECUTE FUNCTION learn.api_learners_only();

-- Удаление аккаунта ученика удаляет его данные целиком.
ALTER TABLE learn.user_settings DROP CONSTRAINT user_settings_user_id_fkey,
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES learn.users(id) ON DELETE CASCADE;
ALTER TABLE learn.user_items DROP CONSTRAINT user_items_user_id_fkey,
    ADD CONSTRAINT user_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES learn.users(id) ON DELETE CASCADE;
ALTER TABLE learn.user_achievements DROP CONSTRAINT user_achievements_user_id_fkey,
    ADD CONSTRAINT user_achievements_user_id_fkey FOREIGN KEY (user_id) REFERENCES learn.users(id) ON DELETE CASCADE;

-- ---------------------------------------------------------------- 2. устройства
-- Устройство регистрируется при входе (вход требует сети). Время регистрации — нижняя граница для
-- клиентского времени событий: подделать прошлое нельзя, будущее ограничивает API (+10 минут).
-- Курсор синхронизации не нужен: /sync/pull отдаёт всё производное состояние ученика целиком.
CREATE TABLE learn.devices (
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL CHECK (length(device_id) BETWEEN 1 AND 100),
    registered_at   timestamptz NOT NULL DEFAULT now(),
    last_sync_at    timestamptz,
    app_version     text CHECK (length(app_version) <= 40),
    PRIMARY KEY (user_id, device_id)
);
DROP TABLE learn.sync_cursors;
-- XP выводится из событий (см. шапку) — отдельный журнал XP был бы второй истиной.
DROP TABLE learn.xp_events;

-- ---------------------------------------------------------------- 3. события
-- Ответ на упражнение — в уроке или в повторении. sense_id — значение слова, которое тренирует
-- ответ (null — упражнение не по словарю: формы, перевод предложения). Ссылки на упражнение и урок —
-- без внешних ключей: их могут удалить в админке, а ответ ученика остаётся.
DROP TABLE learn.review_events;
CREATE TABLE learn.review_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL,
    client_event_id uuid NOT NULL,
    occurred_at     timestamptz NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    source          text NOT NULL CHECK (source IN ('lesson', 'review')),
    sense_id        uuid,
    exercise_id     uuid,
    exercise_type   text CHECK (length(exercise_type) <= 40),
    lesson_id       uuid,
    release_id      uuid REFERENCES content.releases(id),
    outcome         text NOT NULL CHECK (outcome IN ('primary', 'accepted', 'typo_tolerant', 'wrong_form', 'rejected',
                                                      'empty', 'partial', 'submitted')),
    rating          smallint CHECK (rating BETWEEN 0 AND 3),     -- null — вне SRS (свободный ответ)
    response_ms     int CHECK (response_ms BETWEEN 0 AND 86400000),
    answer          text CHECK (length(answer) <= 4000),         -- что ввёл ученик: аналитика, преподаватель
    UNIQUE (user_id, client_event_id)
);
CREATE INDEX idx_review_events_user_sense ON learn.review_events(user_id, sense_id, occurred_at);
CREATE INDEX idx_review_events_user_time ON learn.review_events(user_id, occurred_at);

-- Прогресс урока (решение 10: привязан к релизу, на котором урок начат; completed побеждает).
CREATE TABLE learn.progress_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL,
    client_event_id uuid NOT NULL,
    occurred_at     timestamptz NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    lesson_id       uuid NOT NULL,
    release_id      uuid NOT NULL REFERENCES content.releases(id),
    status          text NOT NULL CHECK (status IN ('in_progress', 'completed')),
    UNIQUE (user_id, client_event_id)
);
CREATE INDEX idx_progress_events_user ON learn.progress_events(user_id, occurred_at);

-- Избранное (по слову) и «учить» (по значению): итог — последнее по времени действие.
CREATE TABLE learn.favorite_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL,
    client_event_id uuid NOT NULL,
    occurred_at     timestamptz NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    lexeme_id       uuid NOT NULL,
    action          text NOT NULL CHECK (action IN ('add', 'remove')),
    UNIQUE (user_id, client_event_id)
);
CREATE INDEX idx_favorite_events_user ON learn.favorite_events(user_id, lexeme_id, occurred_at);

CREATE TABLE learn.study_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL,
    client_event_id uuid NOT NULL,
    occurred_at     timestamptz NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    sense_id        uuid NOT NULL,
    action          text NOT NULL CHECK (action IN ('add', 'remove')),
    UNIQUE (user_id, client_event_id)
);
CREATE INDEX idx_study_events_user ON learn.study_events(user_id, sense_id, occurred_at);

-- Настройки — событие на одно поле: последняя запись побеждает по каждому полю отдельно.
CREATE TABLE learn.setting_change_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    device_id       text NOT NULL,
    client_event_id uuid NOT NULL,
    occurred_at     timestamptz NOT NULL,
    received_at     timestamptz NOT NULL DEFAULT now(),
    field           text NOT NULL CHECK (field IN ('daily_goal_xp', 'goal', 'start_level', 'time_zone', 'onboarded',
                                                    'script_mode', 'interface_lang')),
    value           jsonb NOT NULL,
    UNIQUE (user_id, client_event_id)
);
CREATE INDEX idx_setting_events_user ON learn.setting_change_events(user_id, field, occurred_at);

-- ---------------------------------------------------------------- 4. производное состояние
-- Настройки первого запуска (раздел 35 ТЗ): цель, стартовый уровень, ежедневная цель, часовой пояс
-- (для серии), пройден ли первый запуск.
ALTER TABLE learn.user_settings
    ADD COLUMN goal        text CHECK (goal IN ('self', 'family', 'heritage', 'work_study')),
    ADD COLUMN start_level text CHECK (start_level IN ('A0', 'A1')),
    ADD COLUMN time_zone   text NOT NULL DEFAULT 'Europe/Simferopol' CHECK (length(time_zone) <= 64),
    ADD COLUMN onboarded   boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT user_settings_daily_goal_check CHECK (daily_goal_xp BETWEEN 1 AND 500);

-- SRS по значению слова. Уникальность из 0001 не работает для upsert (NULL в других колонках
-- различаются) — отдельный индекс на значение.
ALTER TABLE learn.user_items
    ADD COLUMN studying   boolean NOT NULL DEFAULT false,      -- в изучении: из урока или кнопкой «учить»
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
-- Без внешнего ключа на значение: редактор сливает и удаляет значения (правка слова, этап 3), и
-- ключ запретил бы править слово, которое кто-то учит. SRS по удалённому значению остаётся в логе,
-- приложение его не показывает (значения нет в словарном пакете).
ALTER TABLE learn.user_items DROP CONSTRAINT user_items_sense_id_fkey;
CREATE UNIQUE INDEX uq_user_items_sense ON learn.user_items(user_id, sense_id) WHERE item_type = 'sense';
CREATE INDEX idx_user_items_due ON learn.user_items(user_id, next_review_at) WHERE studying;

-- Прогресс урока: без внешнего ключа на урок (урок живёт в релизах), с релизом, где начат.
ALTER TABLE learn.user_progress DROP CONSTRAINT user_progress_lesson_id_fkey,
    DROP CONSTRAINT user_progress_user_id_fkey,
    ADD CONSTRAINT user_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES learn.users(id) ON DELETE CASCADE,
    ADD COLUMN release_id uuid REFERENCES content.releases(id),
    ADD COLUMN started_at timestamptz;

CREATE TABLE learn.user_favorites (
    user_id     uuid NOT NULL REFERENCES learn.users(id) ON DELETE CASCADE,
    lexeme_id   uuid NOT NULL,
    added_at    timestamptz NOT NULL,
    PRIMARY KEY (user_id, lexeme_id)
);
-- user_items.is_favorite (0001) не используется: избранное — слово, а SRS — значение.

-- Стартовые достижения (раздел 36 ТЗ). Разблокировка — объединение множеств, дубль гасит PK.
INSERT INTO learn.achievements(code, title, description) VALUES
    ('first_lesson', 'Первый урок', 'Пройден первый урок'),
    ('streak_7', 'Неделя подряд', 'Семь дней подряд с выполненной ежедневной целью'),
    ('words_100', 'Сто слов', '100 слов в изучении'),
    ('a0_done', 'A0 пройден', 'Пройдены все уроки уровня A0');

-- ---------------------------------------------------------------- 5. права API
GRANT INSERT ON learn.devices TO qirim_api;
GRANT UPDATE (last_sync_at, app_version) ON learn.devices TO qirim_api;
GRANT INSERT ON learn.review_events, learn.progress_events, learn.favorite_events, learn.study_events,
    learn.setting_change_events TO qirim_api;
GRANT INSERT, UPDATE ON learn.user_settings, learn.user_items, learn.user_progress TO qirim_api;
GRANT INSERT, DELETE ON learn.user_favorites TO qirim_api;
GRANT INSERT ON learn.user_achievements TO qirim_api;
