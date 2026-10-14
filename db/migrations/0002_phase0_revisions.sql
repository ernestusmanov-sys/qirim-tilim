-- Qırım Tilim — пересмотр схемы по итогам Фазы 0 (draft v1, 2026-10-14)
-- Status: DRAFT for owner review, not for execution against a live system yet.
--
-- 0001 строилась по одному образцу (буква «А» рус.-крт. словаря). Фаза 0 разобрала все
-- первичные источники (docs/architecture/10-phase0-findings.md). Каждое изменение ниже
-- помечено ссылкой на находку; сводная таблица «находка → изменение» —
-- docs/architecture/11-schema-revisions.md.
--
-- Принципы не меняются: src.* — сырьё, никогда не перезаписывается; lang.* — канон,
-- только через редактора; расхождения источников — lang.conflicts, не эвристика.

-- =========================================================
-- 1. src: источники, редакции, файлы
-- =========================================================
-- Находка: у одного словаря несколько редакций (рус.-крт.: по буквам 2008/2014,
-- фразеология: 2012 → 2015-04 → 2015-05, уроки: отдельные файлы 2011–2015 и сводные 2018).
-- Первичной считается самая поздняя (09-owner-decisions.md), остальные — для сверки.
-- Находка: источники трёхъязычные (рус./крт./укр.), украинский не импортируется.
-- Находка: кроме словарей есть учебные материалы (газетные уроки, пособия по культуре речи).

ALTER TABLE src.sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE src.sources ADD CONSTRAINT sources_kind_check
    CHECK (kind IN ('owner_dictionary','owner_textbook','owner_periodical',
                    'external_dictionary','external_authority','book','secondary_db','other'));
ALTER TABLE src.sources DROP CONSTRAINT sources_direction_check;
ALTER TABLE src.sources ADD CONSTRAINT sources_direction_check
    CHECK (direction IN ('ru_to_kt','kt_to_ru','kt_to_kt','multilingual','none','other'));
ALTER TABLE src.sources
    ADD COLUMN content_type text
        CHECK (content_type IN ('general_dictionary','phraseology','terminology','thematic',
                                'lessons','speech_culture','etiquette','other')),
    ADD COLUMN languages    text[] NOT NULL DEFAULT '{}',   -- языки в источнике: {'ru','kt','uk'}
    ADD COLUMN imported_languages text[] NOT NULL DEFAULT '{}',  -- что импортируется: {'ru','kt'}
    ADD COLUMN short_code   text UNIQUE,                    -- 'И.Г.', 'Б.Ч.', 'К.к.' для внешних авторитетов
    ADD COLUMN notes        text;
COMMENT ON COLUMN src.sources.kind IS
    'external_authority — источник, на который ссылается словарь владельца (И.Г. — Гаспринский, '
    'Б.Ч. — Чобанзаде, К.к. — Codex Cumanicus); secondary_db — dictionary.db (Lügat), только сверка.';

ALTER TABLE src.source_files DROP CONSTRAINT source_files_format_check;
ALTER TABLE src.source_files ADD CONSTRAINT source_files_format_check
    CHECK (format IN ('xlsx','xls','csv','doc','docx','rtf','pmd','p65','pdf','djvu','txt','image','sqlite'));
ALTER TABLE src.source_files
    ADD COLUMN original_name  text,                 -- имя файла в архиве владельца
    ADD COLUMN archive_path   text,                 -- путь в архиве (для сверки с владельцем)
    ADD COLUMN edition_date   date,                 -- дата редакции (mtime исходного .doc)
    ADD COLUMN edition_role   text NOT NULL DEFAULT 'primary'
        CHECK (edition_role IN ('primary','comparison','secondary','not_imported')),
    ADD COLUMN covers         text,                 -- какую часть источника покрывает: 'А', 'К–Я', 'уроки 61–100'
    ADD COLUMN derived_from_id uuid REFERENCES src.source_files(id),   -- .docx, сконвертированный из .doc
    ADD COLUMN notes          text;

ALTER TABLE src.import_batches
    ADD COLUMN parser         text,                 -- 'tools/phase0/parse_krt_rus.py'
    ADD COLUMN parser_version text,                 -- git sha парсера
    ADD COLUMN summary        jsonb;                -- счётчики статусов/замечаний из SUMMARY.md

-- =========================================================
-- 2. src.source_entries — не только статьи словаря
-- =========================================================
-- Находка: единицы источника бывают разные: статья словаря, строка таблицы фразеологии,
-- блок урока, пример ошибки, пункт приложения, раздел этикета.
-- Находка: парсеры выдают структурный разбор, замечания (→ needs_review) и пометки
-- (не влияют на статус) — это разные поля. Дословные повторы помечаются, не схлопываются.

ALTER TABLE src.source_entries
    ADD COLUMN entry_kind     text NOT NULL DEFAULT 'dictionary_entry'
        CHECK (entry_kind IN ('dictionary_entry','phraseology_entry','lesson_block','error_example',
                              'appendix_item','etiquette_section','front_matter')),
    ADD COLUMN location       text,                 -- 'абзац 503–505', 'строка 1160', 'таблица 1, строка 7'
    ADD COLUMN section        text,                 -- буква раздела, номер урока, тема/подборка
    ADD COLUMN parsed         jsonb,                -- полный результат парсера (как в phase0/parsed/*.json)
    ADD COLUMN parse_notes    jsonb,                -- пометки, не влияющие на статус: headword_without_stress, ...
    ADD COLUMN duplicate_of_id uuid REFERENCES src.source_entries(id);
ALTER TABLE src.source_entries DROP CONSTRAINT source_entries_parse_status_check;
ALTER TABLE src.source_entries ADD CONSTRAINT source_entries_parse_status_check
    CHECK (parse_status IN ('unparsed','auto_parsed','needs_review','duplicate','reviewed'));
COMMENT ON COLUMN src.source_entries.headword_spans IS
    'Руны с оформлением. Формат парсеров Фазы 0: [{text, kind}], kind ⊂ {B, I, BI, ^, ""}.';
CREATE INDEX idx_source_entries_kind ON src.source_entries(entry_kind);

-- =========================================================
-- 3. src.entry_senses / src.lexeme_candidates — оба направления словаря
-- =========================================================
-- Находка: в крт.-рус. направлении у значения нет «kt_text_raw» — переводы русские.
-- Находка: в значении есть отсылки (см., ср., отриц. от …), примеры-пары КТ↔РУ,
-- свидетельства внешних авторитетов (К.к. у заглавия → attested_in).

ALTER TABLE src.entry_senses ALTER COLUMN kt_text_raw DROP NOT NULL;
ALTER TABLE src.entry_senses
    ADD COLUMN target_language  text CHECK (target_language IN ('kt','ru')),
    ADD COLUMN translations_raw text,               -- переводы значения, как в источнике
    ADD COLUMN refs             jsonb,              -- [{type:'см.', target:'тыйнакъ'}, ...]
    ADD COLUMN examples         jsonb,              -- [{kt, kt_stress_positions, ru:[...]}, ...]
    ADD COLUMN attested_in      text[];             -- short_code внешних авторитетов: {'К.к.'}

ALTER TABLE src.lexeme_candidates
    ADD COLUMN "language"        text NOT NULL DEFAULT 'kt' CHECK ("language" IN ('kt','ru')),
    ADD COLUMN candidate_kind    text NOT NULL DEFAULT 'translation'
        CHECK (candidate_kind IN ('headword','translation','variant','example','phrase')),
    ADD COLUMN stress_positions  int[],             -- во фразе ударений может быть несколько
    ADD COLUMN alternatives      text[],            -- «(я да X)» внутри кандидата
    ADD COLUMN attribution_source_id uuid REFERENCES src.sources(id);   -- вариант «- И.Г.»
COMMENT ON COLUMN src.lexeme_candidates.stress_position IS
    'Устарело: используйте stress_positions (int[]). Оставлено для совместимости с 0001.';

-- =========================================================
-- 4. lang: лексема — не только слово
-- =========================================================
-- Находка: фразеологизм (5 000 записей 2015 г.), пословица (уроки, приложения),
-- речевая формула (этикет), термин (терминологический) — та же модель «единица ↔ значения ↔
-- переводы», что и слово. Отдельных таблиц под каждый вид не заводим.
-- Находка: омонимы (аба¹, аба²), грамматическая справка «(-чы)», ударение в многословных
-- единицах в нескольких местах.

ALTER TABLE lang.lexemes
    ADD COLUMN lexeme_kind    text NOT NULL DEFAULT 'word'
        CHECK (lexeme_kind IN ('word','compound','idiom','proverb','saying','speech_formula','term')),
    ADD COLUMN homonym_index  int,                  -- аба¹ → 1
    ADD COLUMN stress_positions int[],              -- позиции ударных гласных в lemma_cyrillic
    ADD COLUMN grammar_note   text;                 -- «(-чы)», «(-ты)»: аффикс как в источнике
CREATE INDEX idx_lexemes_kind ON lang.lexemes(lexeme_kind);
CREATE UNIQUE INDEX uq_lexemes_lemma_homonym
    ON lang.lexemes("language", lemma_cyrillic, lexeme_kind, coalesce(homonym_index, 0));

-- Варианты единицы. Находка: «(я да X)» — 1 872 во фразеологии; «(шиведе: X)» — диалект,
-- «(лакъ. X)» — разговорное; «(диал. X)» и «(X - И.Г.)» у заглавий словаря.
CREATE TABLE lang.lexeme_variants (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lexeme_id       uuid NOT NULL REFERENCES lang.lexemes(id),
    "text"          text NOT NULL,
    stress_positions int[],
    variant_kind    text NOT NULL DEFAULT 'alternative'
        CHECK (variant_kind IN ('alternative','dialect','colloquial','vernacular','archaic','spelling')),
    attribution_source_id uuid REFERENCES src.sources(id),   -- И.Г., Б.Ч., К.к.
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved'))
);
CREATE INDEX idx_lexeme_variants_lexeme ON lang.lexeme_variants(lexeme_id);

-- Связи между единицами. Находка: фразеологизм внутри статьи слова (<> …) принадлежит
-- этому слову; отсылки «см.», «ср.», «ант.», «отриц. от», «понуд. от» …
CREATE TABLE lang.lexeme_relations (
    from_lexeme_id  uuid NOT NULL REFERENCES lang.lexemes(id),
    to_lexeme_id    uuid NOT NULL REFERENCES lang.lexemes(id),
    relation        text NOT NULL
        CHECK (relation IN ('phrase_of','see','compare','synonym','antonym','derived_from','same_as')),
    relation_raw    text,                          -- как в источнике: 'отриц. от', 'понуд. от'
    "position"      int,                           -- порядок слова во фразе (для phrase_of)
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved')),
    PRIMARY KEY (from_lexeme_id, to_lexeme_id, relation),
    CHECK (from_lexeme_id <> to_lexeme_id)
);

-- Значение. Находка: вопрос управления («кому», «на что» — 714 фраз), толкование в скобках
-- (по-русски и по-крымскотатарски), пометы употребления.
ALTER TABLE lang.senses
    ADD COLUMN government_ru  text,                -- 'кого, что'
    ADD COLUMN government_kt  text,                -- '(бирине)'
    ADD COLUMN gloss_kt       text;                -- крымскотатарское пояснение «(эвленеджек яш акъкъында)»

CREATE TABLE lang.sense_labels (                   -- пометы значения из контролируемого списка
    sense_id        uuid NOT NULL REFERENCES lang.senses(id),
    label_code      text NOT NULL REFERENCES lang.labels(code),
    PRIMARY KEY (sense_id, label_code)
);
-- Находка: инвентарь помет собран (phase0/survey/labels.csv), но владелец проработает его позже.
-- До этого пометы, которых нет в lang.labels, хранятся сырыми:
ALTER TABLE lang.senses ADD COLUMN labels_raw text[];
ALTER TABLE lang.labels DROP CONSTRAINT labels_kind_check;
ALTER TABLE lang.labels ADD CONSTRAINT labels_kind_check
    CHECK (kind IN ('grammar','domain','style','usage','dialect','reference'));

-- Перевод. Находка: в русских переводах фразеологии тоже размечено ударение.
ALTER TABLE lang.translations
    ADD COLUMN stress_positions int[],
    ADD COLUMN gloss          text;                -- пояснение к переводу «(о надоедливом человеке)»

-- Свидетельство. Находка: К.к./И.Г./Б.Ч. — это не прямой источник, а ссылка из статьи
-- владельца на внешний авторитет. Нужно различать «видели в источнике» и «источник цитирует».
ALTER TABLE lang.attestations
    ADD COLUMN attestation_kind text NOT NULL DEFAULT 'direct'
        CHECK (attestation_kind IN ('direct','cited_authority')),
    ADD COLUMN variant_id     uuid REFERENCES lang.lexeme_variants(id),
    ADD COLUMN edition_role   text;                -- копия src.source_files.edition_role на момент импорта
ALTER TABLE lang.attestations DROP CONSTRAINT attestations_check;
ALTER TABLE lang.attestations ADD CONSTRAINT attestations_target_check
    CHECK (num_nonnulls(lexeme_id, sense_id, translation_id, word_form_id, variant_id) = 1);

-- Предложения-примеры. Находка: примеры приходят и из словарей, и из уроков; нужен статус.
ALTER TABLE lang.sentences
    ADD COLUMN stress_positions int[],
    ADD COLUMN review_status  text NOT NULL DEFAULT 'imported'
        CHECK (review_status IN ('draft','imported','needs_review','verified','approved'));

-- Тематические группы. Находка: словарики уроков («Осюмликлернинъ ады», «Анатомия терминлери»)
-- дают группы с двуязычными названиями; тематический словарь 2011 г. (50+ тем) в архиве не найден.
ALTER TABLE lang.categories
    ADD COLUMN name_kt        text,
    ADD COLUMN origin         text NOT NULL DEFAULT 'manual' CHECK (origin IN ('source','manual','ai')),
    ADD COLUMN source_entry_id uuid REFERENCES src.source_entries(id),
    ADD COLUMN review_status  text NOT NULL DEFAULT 'draft'
        CHECK (review_status IN ('draft','imported','needs_review','verified','approved'));

-- Типичные ошибки. Находка: «Къулагъыма ве козюме чалынгъан янълышлар» — 550 примеров
-- «ошибка → правильно + пояснение» в 41 теме. Это знание о языке (правила употребления),
-- из него строятся упражнения «найди ошибку» (content.exercises), поэтому в lang.
CREATE TABLE lang.usage_errors (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    wrong_text      text NOT NULL,
    right_texts     text[] NOT NULL DEFAULT '{}',   -- у части примеров исправления нет (только «непонятно»)
    explanation_kt  text,
    error_topic     text,                           -- тема «мевзу» из пособия
    error_category  text,                           -- calque, affix, word_order, stress, semantics, ... (позже)
    source_entry_id uuid REFERENCES src.source_entries(id),
    review_status   text NOT NULL DEFAULT 'imported'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved'))
);

-- =========================================================
-- 5. content: тексты и диалоги из уроков владельца
-- =========================================================
-- Находка: уроки — газетные полосы: проза (321), стихи (191), диалоги (27 + 27 в этикете).
-- По ТЗ уроки приложения собирает администратор; эти тексты — материал для блоков
-- reading/dialogue, с указанием источника и статусом проверки.

ALTER TABLE content.texts
    ADD COLUMN text_kind      text NOT NULL DEFAULT 'prose'
        CHECK (text_kind IN ('prose','poem','song','tale','legend','article','letter','other')),
    ADD COLUMN "language"     text NOT NULL DEFAULT 'kt' CHECK ("language" IN ('kt','ru','mixed')),
    ADD COLUMN author         text,
    ADD COLUMN body_latin_verification text
        CHECK (body_latin_verification IN ('auto_generated','needs_review','verified')),
    ADD COLUMN source_entry_id uuid REFERENCES src.source_entries(id),
    ADD COLUMN review_status  text NOT NULL DEFAULT 'draft'
        CHECK (review_status IN ('draft','imported','needs_review','verified','approved'));
COMMENT ON COLUMN content.texts.body_latin IS
    'Латиница как источник (уроки 1–42, 2010 г.) или ручная; авто — только со статусом auto_generated (раздел 10 ТЗ).';

ALTER TABLE content.dialogues
    ADD COLUMN source_entry_id uuid REFERENCES src.source_entries(id),
    ADD COLUMN review_status  text NOT NULL DEFAULT 'draft'
        CHECK (review_status IN ('draft','imported','needs_review','verified','approved'));

-- =========================================================
-- 6. Барьер для AI — распространяем на новые таблицы
-- =========================================================
-- Набросок триггера из 0001 (ops.block_ai_approval) должен вешаться и на:
-- lang.lexeme_variants, lang.lexeme_relations, lang.usage_errors, lang.sentences,
-- lang.categories, content.texts, content.dialogues.
-- Сам триггер по-прежнему не включён: решение о механизме (app.actor_type) — вместе с API.
