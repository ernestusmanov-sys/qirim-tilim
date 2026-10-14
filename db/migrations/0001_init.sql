-- Qırım Tilim — DB schema draft v0 (PostgreSQL)
-- Status: DRAFT for review, not for execution against a live system yet.
-- Reflects architecture doc + findings from parsing sample dictionary "а.docx".
-- Five schemas: src (raw imports), lang (canonical language DB), content
-- (courses/lessons/exercises), learn (users/progress/SRS), ops (audit/revisions).

-- Requires PostgreSQL >= 13 (gen_random_uuid() is built in) and the contrib extension
-- pg_trgm for the gin_trgm_ops indexes below.
-- (Added 2026-10-14: without it this file failed on a clean database; checked on PostgreSQL 16.)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS src;
CREATE SCHEMA IF NOT EXISTS lang;
CREATE SCHEMA IF NOT EXISTS content;
CREATE SCHEMA IF NOT EXISTS learn;
CREATE SCHEMA IF NOT EXISTS ops;

-- =========================================================
-- SCHEMA: src  — raw source material, never overwritten
-- =========================================================

CREATE TABLE src.sources (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title           text NOT NULL,
    author          text,
    "year"          int,
    publisher       text,
    kind            text NOT NULL CHECK (kind IN ('owner_dictionary','external_dictionary','book','other')),
    direction       text CHECK (direction IN ('ru_to_kt','kt_to_ru','kt_to_kt','other')),
    license_note    text,               -- rights/redistribution note, free text
    redistribution_allowed boolean NOT NULL DEFAULT false,  -- gates publish-time API exposure
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE src.source_files (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id       uuid NOT NULL REFERENCES src.sources(id),
    storage_key     text NOT NULL,      -- object storage path
    sha256          text NOT NULL,
    format          text NOT NULL CHECK (format IN ('xlsx','xls','csv','docx','pdf','txt','image')),
    page_count      int,
    uploaded_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source_id, sha256)
);

CREATE TABLE src.import_batches (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_file_id  uuid NOT NULL REFERENCES src.source_files(id),
    status          text NOT NULL DEFAULT 'staged'
                    CHECK (status IN ('staged','preview_ready','confirmed','rejected','merged')),
    column_mapping  jsonb,              -- for tabular imports (xlsx/csv)
    started_at      timestamptz NOT NULL DEFAULT now(),
    confirmed_by    uuid,               -- FK to learn.users, added once that table exists
    confirmed_at    timestamptz
);

-- One row per dictionary entry as extracted from the source, before any
-- interpretation. Formatting is preserved as spans, not flattened.
CREATE TABLE src.source_entries (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id uuid NOT NULL REFERENCES src.import_batches(id),
    ordinal         int NOT NULL,       -- position within the source (row/entry order)
    page            int,
    bbox            jsonb,              -- OCR position, if applicable
    headword_raw    text,               -- plain text, for search/dedup only
    body_raw        text,               -- plain text, for search/dedup only
    headword_spans  jsonb NOT NULL,     -- [{text,bold,italic,superscript}, ...]
    body_spans      jsonb NOT NULL,     -- same shape, preserves stress/labels/examples
    ocr_confidence  numeric,            -- null for text-layer sources
    parse_status    text NOT NULL DEFAULT 'unparsed'
                    CHECK (parse_status IN ('unparsed','auto_parsed','needs_review','reviewed')),
    parse_issues    jsonb,              -- list of flags: missing_headword, no_stress, dup_headword, ...
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_source_entries_batch ON src.source_entries(import_batch_id);
CREATE INDEX idx_source_entries_headword_trgm ON src.source_entries USING gin (headword_raw gin_trgm_ops);

-- Structured pieces extracted from one source_entry's body: senses, raw KT
-- translation candidates, russian examples, labels. Kept separate from the
-- canonical lang.* tables until an editor resolves them into lexemes.
CREATE TABLE src.entry_senses (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_entry_id uuid NOT NULL REFERENCES src.source_entries(id),
    sense_number    int,                -- null if entry has a single, unnumbered sense
    labels          text[],             -- e.g. {'сов.','мед.'}
    kt_text_raw     text NOT NULL,      -- extracted candidate KT translation(s), unsplit
    ru_examples_raw text[],             -- bold-run example sentences (ru), unlinked
    notes_raw       text                -- parenthesized explanations/authorship/etymology, unclassified
);

CREATE TABLE src.lexeme_candidates (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_sense_id  uuid NOT NULL REFERENCES src.entry_senses(id),
    kt_text         text NOT NULL,      -- one candidate word/phrase, split out of kt_text_raw
    stress_position int,                -- character offset of stressed vowel, if marked
    usage_label     text,               -- 'dialect' | 'archaic' | ... if flagged in source
    resolved_lexeme_id uuid,            -- FK to lang.lexemes once an editor merges/creates it
    resolution_status text NOT NULL DEFAULT 'pending'
                    CHECK (resolution_status IN ('pending','merged','created_new','rejected')),
    resolved_by     uuid,
    resolved_at     timestamptz
);

CREATE TABLE src.import_issues (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_entry_id uuid NOT NULL REFERENCES src.source_entries(id),
    issue_type      text NOT NULL,      -- 'missing_headword','duplicate_headword','ocr_low_confidence','typo_suspected', ...
    detail          text,
    resolved        boolean NOT NULL DEFAULT false
);

-- =========================================================
-- SCHEMA: lang — canonical, reviewed language database
-- =========================================================

CREATE TABLE lang.labels (          -- controlled vocabulary for abbreviations (пометки)
    code            text PRIMARY KEY,   -- e.g. 'сов.', 'мед.'
    kind            text NOT NULL CHECK (kind IN ('grammar','domain','style','dialect','reference')),
    expansion_ru    text NOT NULL,      -- 'совершенный вид'
    expansion_kt    text
);

CREATE TABLE lang.lexemes (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "language"      text NOT NULL CHECK ("language" IN ('kt','ru')),  -- kt = Crimean Tatar entries; ru kept for headword anchors
    lemma_cyrillic  text NOT NULL,
    part_of_speech  text,
    cefr_level      text,               -- A0..C1, filled in later
    frequency_rank  int,                -- null until a corpus exists
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_lexemes_lemma_trgm ON lang.lexemes USING gin (lemma_cyrillic gin_trgm_ops);

CREATE TABLE lang.spellings (       -- script variants (cyr/lat) for any spellable entity
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lexeme_id       uuid REFERENCES lang.lexemes(id),
    word_form_id    uuid,            -- REFERENCES lang.word_forms(id), added below via ALTER
    "script"        text NOT NULL CHECK ("script" IN ('cyr','lat')),
    latin_standard  text,            -- which Latin convention, if script='lat'
    "text"          text NOT NULL,
    origin          text NOT NULL CHECK (origin IN ('source','manual','auto')),
    verification    text NOT NULL DEFAULT 'needs_review'
                    CHECK (verification IN ('auto_generated','needs_review','verified')),
    is_primary      boolean NOT NULL DEFAULT false,
    CHECK (lexeme_id IS NOT NULL OR word_form_id IS NOT NULL)
);

CREATE TABLE lang.senses (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lexeme_id       uuid NOT NULL REFERENCES lang.lexemes(id),
    sense_order     int NOT NULL DEFAULT 1,
    gloss_ru        text,               -- short definition, if distinct from translations
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved'))
);

CREATE TABLE lang.translations (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sense_id        uuid NOT NULL REFERENCES lang.senses(id),
    "language"      text NOT NULL,      -- 'ru','kt', room for others later
    "text"          text NOT NULL,
    kind            text NOT NULL DEFAULT 'primary'
                    CHECK (kind IN ('primary','accepted','extra','rejected')),
    usage_label     text,               -- 'dialect' | 'archaic' | 'neologism' | null
    authorship_note text,               -- e.g. author initials found in source (needs confirmation)
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved'))
);

CREATE TABLE lang.word_forms (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lexeme_id       uuid NOT NULL REFERENCES lang.lexemes(id),
    is_lemma        boolean NOT NULL DEFAULT false,
    features        jsonb NOT NULL DEFAULT '{}',  -- {case:'dative', number:'plural', ...} from a controlled feature set
    form_cyrillic   text NOT NULL,
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','imported','needs_review','verified','approved'))
);
ALTER TABLE lang.spellings
    ADD CONSTRAINT fk_spellings_word_form FOREIGN KEY (word_form_id) REFERENCES lang.word_forms(id);

CREATE TABLE lang.morphemes (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "text"          text NOT NULL,
    kind            text NOT NULL CHECK (kind IN ('root','stem','affix','ending'))
);

CREATE TABLE lang.form_morphs (      -- morphological breakdown of a word_form (populated later)
    word_form_id    uuid NOT NULL REFERENCES lang.word_forms(id),
    morpheme_id     uuid NOT NULL REFERENCES lang.morphemes(id),
    "position"      int NOT NULL,
    PRIMARY KEY (word_form_id, "position")
);

CREATE TABLE lang.sentences (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "language"      text NOT NULL CHECK ("language" IN ('kt','ru')),
    "text"          text NOT NULL,
    translation_of  uuid REFERENCES lang.sentences(id),  -- links ru example <-> kt example pair
    source_entry_id uuid REFERENCES src.source_entries(id)
);

CREATE TABLE lang.sentence_tokens (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sentence_id     uuid NOT NULL REFERENCES lang.sentences(id),
    "position"      int NOT NULL,
    surface_text    text NOT NULL,
    word_form_id    uuid REFERENCES lang.word_forms(id),  -- null until tagged
    UNIQUE (sentence_id, "position")
);

CREATE TABLE lang.attestations (     -- provenance: canonical fact <-> raw source record
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id       uuid NOT NULL REFERENCES src.sources(id),
    source_entry_id uuid REFERENCES src.source_entries(id),
    lexeme_id       uuid REFERENCES lang.lexemes(id),
    sense_id        uuid REFERENCES lang.senses(id),
    translation_id  uuid REFERENCES lang.translations(id),
    word_form_id    uuid REFERENCES lang.word_forms(id),
    CHECK (num_nonnulls(lexeme_id, sense_id, translation_id, word_form_id) = 1)
);

CREATE TABLE lang.conflicts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lexeme_id       uuid REFERENCES lang.lexemes(id),
    sense_id        uuid REFERENCES lang.senses(id),
    description     text NOT NULL,
    status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
    resolution      text,               -- 'primary' | 'accepted' | 'dialect' | 'deprecated' | 'needs_review'
    resolution_note text,
    resolved_by     uuid,
    resolved_at     timestamptz
);

CREATE TABLE lang.conflict_candidates (
    conflict_id     uuid NOT NULL REFERENCES lang.conflicts(id),
    attestation_id  uuid NOT NULL REFERENCES lang.attestations(id),
    PRIMARY KEY (conflict_id, attestation_id)
);

CREATE TABLE lang.categories (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name            text NOT NULL,
    parent_id       uuid REFERENCES lang.categories(id)
);

CREATE TABLE lang.lexeme_categories (
    lexeme_id       uuid NOT NULL REFERENCES lang.lexemes(id),
    category_id     uuid NOT NULL REFERENCES lang.categories(id),
    PRIMARY KEY (lexeme_id, category_id)
);

CREATE TABLE lang.tags (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name            text NOT NULL UNIQUE
);

CREATE TABLE lang.audio (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    storage_key     text NOT NULL,
    lexeme_id       uuid REFERENCES lang.lexemes(id),
    sentence_id     uuid REFERENCES lang.sentences(id),
    speaker_type    text NOT NULL CHECK (speaker_type IN ('native','tts')),
    speaker_note    text,               -- name/role if native
    recorded_at     date,
    quality         text,
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','needs_review','verified','approved')),
    CHECK (num_nonnulls(lexeme_id, sentence_id) = 1)
);

CREATE TABLE lang.images (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    storage_key     text NOT NULL,
    lexeme_id       uuid REFERENCES lang.lexemes(id)
);

-- =========================================================
-- SCHEMA: content — courses, lessons, exercises (published via releases)
-- =========================================================

CREATE TABLE content.courses (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title           text NOT NULL,
    description     text
);

CREATE TABLE content.levels (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id       uuid NOT NULL REFERENCES content.courses(id),
    code            text NOT NULL,      -- 'A0','A1',...
    "order"         int NOT NULL
);

CREATE TABLE content.sections (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    level_id        uuid NOT NULL REFERENCES content.levels(id),
    title           text NOT NULL,
    "order"         int NOT NULL
);

CREATE TABLE content.topics (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    section_id      uuid NOT NULL REFERENCES content.sections(id),
    title           text NOT NULL,
    "order"         int NOT NULL
);

CREATE TABLE content.lessons (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    topic_id        uuid NOT NULL REFERENCES content.topics(id),
    title           text NOT NULL,
    "order"         int NOT NULL,
    is_published    boolean NOT NULL DEFAULT false
);

CREATE TABLE content.lesson_blocks (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lesson_id       uuid NOT NULL REFERENCES content.lessons(id),
    block_type      text NOT NULL,      -- 'text','rule','word_card','image','audio','video','example',
                                         -- 'table','exercise','dialogue','reading','test','review'
    "order"         int NOT NULL,
    schema_version  int NOT NULL DEFAULT 1,
    props           jsonb NOT NULL DEFAULT '{}',  -- references lexeme_id/exercise_id/audio_id etc by id
    exercise_id     uuid                -- REFERENCES content.exercises(id), nullable, added below
);

CREATE TABLE content.exercises (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exercise_type   text NOT NULL,      -- 'vocab_choose_translation','vocab_match','grammar_pick_case',
                                         -- 'reading_answer','listening_choose','translate_ru_kt', ...
    config          jsonb NOT NULL,     -- type-specific config, validated against a per-type JSON schema
    lexeme_ids      uuid[],             -- lexemes this exercise targets, for SRS linkage
    word_form_ids   uuid[],
    review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','ai_generated','needs_review','approved')),
    generated_by    text NOT NULL DEFAULT 'human' CHECK (generated_by IN ('human','ai'))
);
ALTER TABLE content.lesson_blocks
    ADD CONSTRAINT fk_lesson_blocks_exercise FOREIGN KEY (exercise_id) REFERENCES content.exercises(id);

CREATE TABLE content.answer_rules (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exercise_id     uuid NOT NULL REFERENCES content.exercises(id),
    match_kind      text NOT NULL CHECK (match_kind IN ('exact','normalized','regex')),
    "value"         text NOT NULL,
    correctness     text NOT NULL DEFAULT 'accepted' CHECK (correctness IN ('primary','accepted','rejected'))
);

CREATE TABLE content.grammar_topics (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title           text NOT NULL,
    explanation_md  text,
    "order"         int
);

CREATE TABLE content.texts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title           text NOT NULL,
    cefr_level      text,
    body_cyrillic   text NOT NULL,
    body_latin      text,
    translation_ru  text,
    audio_id        uuid REFERENCES lang.audio(id)
);

CREATE TABLE content.dialogues (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title           text NOT NULL,
    scenario        text,               -- 'знакомство','магазин', ...
    turns           jsonb NOT NULL      -- ordered list of {speaker, text_cyr, text_lat, audio_id}
);

CREATE TABLE content.releases (        -- immutable published snapshots
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id       uuid NOT NULL REFERENCES content.courses(id),
    version         int NOT NULL,
    snapshot        jsonb NOT NULL,     -- fully resolved content tree, no dangling references
    published_by    uuid,
    published_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (course_id, version)
);

-- =========================================================
-- SCHEMA: learn — users, progress, SRS
-- =========================================================

CREATE TABLE learn.users (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           text UNIQUE,
    password_hash   text,
    display_name    text,
    role            text NOT NULL DEFAULT 'learner'
                    CHECK (role IN ('learner','owner','editor','reviewer','author','analyst','support')),
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE learn.user_settings (
    user_id         uuid PRIMARY KEY REFERENCES learn.users(id),
    script_mode     text NOT NULL DEFAULT 'cyrillic_only'
                    CHECK (script_mode IN ('cyrillic_only','cyrillic_and_latin','latin_only')),
    daily_goal_xp   int NOT NULL DEFAULT 20,
    interface_lang  text NOT NULL DEFAULT 'ru'
);

CREATE TABLE learn.user_items (        -- one SRS-trackable unit per user (sense, form, or grammar point)
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id),
    item_type       text NOT NULL CHECK (item_type IN ('sense','word_form','grammar_topic')),
    sense_id        uuid REFERENCES lang.senses(id),
    word_form_id    uuid REFERENCES lang.word_forms(id),
    grammar_topic_id uuid REFERENCES content.grammar_topics(id),
    is_favorite     boolean NOT NULL DEFAULT false,
    srs_state       jsonb NOT NULL DEFAULT '{}',   -- algorithm-specific state, derived from review_events
    next_review_at  timestamptz,
    UNIQUE (user_id, item_type, sense_id, word_form_id, grammar_topic_id)
);

CREATE TABLE learn.review_events (     -- append-only log; source of truth for SRS
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_item_id    uuid NOT NULL REFERENCES learn.user_items(id),
    reviewed_at     timestamptz NOT NULL DEFAULT now(),
    correct         boolean NOT NULL,
    response_ms     int,
    exercise_id     uuid REFERENCES content.exercises(id)
);

CREATE TABLE learn.user_progress (
    user_id         uuid NOT NULL REFERENCES learn.users(id),
    lesson_id       uuid NOT NULL REFERENCES content.lessons(id),
    status          text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
    completed_at    timestamptz,
    PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE learn.xp_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES learn.users(id),
    amount          int NOT NULL,
    reason          text NOT NULL,      -- 'lesson_completed','daily_goal','streak', ...
    occurred_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE learn.achievements (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code            text NOT NULL UNIQUE,
    title           text NOT NULL,
    description     text
);

CREATE TABLE learn.user_achievements (
    user_id         uuid NOT NULL REFERENCES learn.users(id),
    achievement_id  uuid NOT NULL REFERENCES learn.achievements(id),
    earned_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, achievement_id)
);

CREATE TABLE learn.sync_cursors (      -- offline sync bookkeeping per device
    user_id         uuid NOT NULL REFERENCES learn.users(id),
    device_id       text NOT NULL,
    last_synced_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, device_id)
);

-- =========================================================
-- SCHEMA: ops — audit, revisions, AI staging
-- =========================================================

CREATE TABLE ops.revisions (           -- append-only change log for any lang.*/content.* row
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_table    text NOT NULL,     -- e.g. 'lang.translations'
    entity_id       uuid NOT NULL,
    "version"       int NOT NULL,
    actor_type      text NOT NULL CHECK (actor_type IN ('human','ai','import')),
    actor_id        uuid,
    old_value       jsonb,
    new_value       jsonb,
    changed_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_revisions_entity ON ops.revisions(entity_table, entity_id);

CREATE TABLE ops.admin_audit (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id        uuid NOT NULL REFERENCES learn.users(id),
    action          text NOT NULL,
    target_table    text,
    target_id       uuid,
    detail          jsonb,
    occurred_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.ai_suggestions (      -- everything AI proposes lands here, never directly in lang/content
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    target_table    text NOT NULL,     -- what this would become if approved
    payload         jsonb NOT NULL,
    status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','approved','rejected')),
    reviewed_by     uuid REFERENCES learn.users(id),
    reviewed_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.backups_log (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    backup_kind     text NOT NULL,     -- 'db','storage'
    location        text NOT NULL,
    taken_at        timestamptz NOT NULL DEFAULT now(),
    verified_restorable boolean
);

-- =========================================================
-- Enforcement: AI/import actors cannot push content to verified/approved
-- =========================================================
-- Illustrative trigger sketch (kept out of lang.* CHECK constraints because it
-- must consult ops.revisions.actor_type, not just the row being written):
--
-- CREATE OR REPLACE FUNCTION ops.block_ai_approval() RETURNS trigger AS $$
-- BEGIN
--   IF NEW.review_status IN ('verified','approved')
--      AND current_setting('app.actor_type', true) = 'ai' THEN
--     RAISE EXCEPTION 'AI actor cannot set review_status to %', NEW.review_status;
--   END IF;
--   RETURN NEW;
-- END; $$ LANGUAGE plpgsql;
-- (attach as BEFORE INSERT OR UPDATE trigger on every lang.* table with review_status)
