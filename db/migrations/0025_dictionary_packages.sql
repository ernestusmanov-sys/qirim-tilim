-- =========================================================
-- 0025 — словарный пакет для приложения собирается заранее (18-stage6-plan.md; 19-render-deploy.md)
-- =========================================================
-- Пакет утверждённых слов для приложения без сети на полном объёме (стенд, 49 тыс. слов) собирается
-- около 45 с. Собирать его по первому запросу ученика нельзя: кто-то ждёт минуту, а на бесплатном
-- хостинге — после каждого «сна» сервиса. Теперь: любое изменение словаря двигает счётчик, API в фоне
-- пересобирает пакет и хранит его здесь готовым (gzip); ученик всегда получает уже собранный.

-- Счётчик изменений словаря. Последовательность, а не строка-флаг: nextval не блокирует, параллельные
-- правки редакторов не ждут друг друга. Откат транзакции тоже двигает счётчик — лишняя пересборка, не беда.
CREATE SEQUENCE lang.dictionary_change_seq;

CREATE FUNCTION lang.touch_dictionary() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nextval('lang.dictionary_change_seq');
  RETURN NULL;
END $$;

-- По одной отметке на оператор, не на строку: пакетная загрузка — одно изменение, а не тысячи.
CREATE TRIGGER trg_touch_dictionary AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON lang.lexemes
    FOR EACH STATEMENT EXECUTE FUNCTION lang.touch_dictionary();
CREATE TRIGGER trg_touch_dictionary AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON lang.senses
    FOR EACH STATEMENT EXECUTE FUNCTION lang.touch_dictionary();
CREATE TRIGGER trg_touch_dictionary AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON lang.translations
    FOR EACH STATEMENT EXECUTE FUNCTION lang.touch_dictionary();
CREATE TRIGGER trg_touch_dictionary AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON lang.lexeme_variants
    FOR EACH STATEMENT EXECUTE FUNCTION lang.touch_dictionary();
CREATE TRIGGER trg_touch_dictionary AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON lang.attestations
    FOR EACH STATEMENT EXECUTE FUNCTION lang.touch_dictionary();
-- Названия источников видны в карточке слова.
CREATE TRIGGER trg_touch_dictionary AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON src.sources
    FOR EACH STATEMENT EXECUTE FUNCTION lang.touch_dictionary();

-- Готовые пакеты. built_from — значение счётчика, с которого собран пакет: счётчик ушёл дальше — пора
-- пересобрать. Хранятся два последних: на случай, если новый окажется битым.
CREATE TABLE content.dictionary_packages (
    version      text PRIMARY KEY,                  -- хеш содержимого; он же ETag
    built_from   bigint NOT NULL,
    built_at     timestamptz NOT NULL DEFAULT now(),
    build_ms     int NOT NULL,
    words        int NOT NULL,
    json_bytes   int NOT NULL,
    gzip         bytea NOT NULL
);
CREATE INDEX idx_dictionary_packages_built ON content.dictionary_packages(built_at DESC);

-- Права API (0008). Счётчик двигают триггеры при правках словаря — их делает API от qirim_api.
GRANT USAGE, SELECT ON SEQUENCE lang.dictionary_change_seq TO qirim_api;
GRANT INSERT, DELETE ON content.dictionary_packages TO qirim_api;
GRANT UPDATE (built_from, built_at) ON content.dictionary_packages TO qirim_api;   -- тот же словарь — пакет тот же
