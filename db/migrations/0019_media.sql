-- =========================================================
-- 0019 — этап 4, шаг 5: медиа для уроков (docs/architecture/15-stage4-plan.md)
-- =========================================================
-- Решение владельца 8 (2026-10-15): аудио пока нет; картинки и видео — из сети или сгенерированные.
-- У каждого файла — происхождение и лицензия (раздел 44 ТЗ, юридическая история контента): файл из
-- сети публикуется только со свободной лицензией, автором и страницей источника; сгенерированный — с
-- тем, чем и когда он сгенерирован. Сами байты — во внешнем хранилище (S3 API, решение 14; в разработке
-- локальная папка), в базе — ключ хранилища и сведения о файле.

CREATE TABLE content.media (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind           text NOT NULL CHECK (kind IN ('image', 'video', 'audio')),
    origin         text NOT NULL CHECK (origin IN ('web', 'generated', 'own')),
    -- Файл в хранилище — или ссылка на видео (без копии у нас).
    storage_key    text UNIQUE,
    external_url   text,
    mime           text,
    size_bytes     bigint,
    sha256         text,
    original_name  text,
    caption_ru     text NOT NULL DEFAULT '',          -- что изображено — по-русски (КТ-текст на медиа не ставится)
    author         text,                              -- автор, как указан на странице источника
    source_page    text,                              -- страница, откуда взят файл
    license        text CHECK (license IN ('cc0', 'cc_by', 'cc_by_sa', 'none')),
    generator      text,                              -- чем сгенерировано
    generated_on   date,
    first_published_at timestamptz,                   -- впервые вошло в релиз — с этого момента файл виден ученику
    created_by     uuid REFERENCES learn.users(id),
    updated_by     uuid REFERENCES learn.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(storage_key, external_url) = 1),
    CHECK (external_url IS NULL OR (kind = 'video' AND external_url ~ '^https://'))
);
CREATE INDEX idx_media_created ON content.media(created_at DESC);

-- ---------------------------------------------------------------- права API (0008)
GRANT INSERT, UPDATE ON content.media TO qirim_api;
