-- Qırım Tilim — 0004: очередь редактора (этап 2, docs/architecture/13-stage2-plan.md).
--
-- review_groups — группа одинаковых крымскотатарских написаний из всех основных редакций и
-- предложение, собранное правилами (не AI): уровень, каркас значений из крт.-рус., привязанные
-- подтверждения, неразложенные свидетельства, замечания. Генератор пересчитывает только группы
-- без решения. review_decisions — что решил человек; само слово пишется в lang.* той же
-- транзакцией, что и решение (API, шаг 2).

CREATE TABLE src.review_groups (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_key       text NOT NULL UNIQUE,          -- нормализованное написание: нижний регистр, без ударений
    display         text NOT NULL,                 -- как показывать (самое частое написание в источниках)
    tier            text NOT NULL CHECK (tier IN ('A','B','F','C','D','E')),
                                                   -- А, Б, Ф, В, Г, Д в интерфейсе (13-stage2-plan.md)
    lexeme_kind     text NOT NULL,                 -- предлагаемый lang.lexemes.lexeme_kind
    sources         text[] NOT NULL,               -- коды источников: KR, RK, TS, FS, UR, SC, ET
    source_count    int NOT NULL,
    candidate_count int NOT NULL,
    homonyms        int NOT NULL DEFAULT 1,
    total_senses    int NOT NULL DEFAULT 0,
    confirmed_senses int NOT NULL DEFAULT 0,
    issues          text[] NOT NULL DEFAULT '{}',  -- пусто = «чистое» предложение (можно подтверждать пакетом)
    proposal        jsonb NOT NULL,                -- {lexemes:[{homonym, lemma, senses:[…], variants:[…]}], unmapped:[…], phrases:[…]}
    status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','postponed','decided','rejected','translation_only')),
    generator_version text,
    generated_at    timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_review_groups_queue ON src.review_groups(status, tier, group_key);
CREATE INDEX idx_review_groups_key_trgm ON src.review_groups USING gin (group_key gin_trgm_ops);

CREATE TABLE src.review_decisions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id        uuid NOT NULL REFERENCES src.review_groups(id),
    action          text NOT NULL CHECK (action IN ('create','merge','postpone','reject')),
    payload         jsonb NOT NULL,                -- итог, который подтвердил человек (значения, варианты, привязки)
    lexeme_ids      uuid[],                        -- созданные или дополненные lang.lexemes
    in_batch        boolean NOT NULL DEFAULT false, -- подтверждено пакетом (только чистые группы)
    decided_by      uuid NOT NULL REFERENCES learn.users(id),
    decided_at      timestamptz NOT NULL DEFAULT now(),
    note            text
);
CREATE INDEX idx_review_decisions_group ON src.review_decisions(group_id);
