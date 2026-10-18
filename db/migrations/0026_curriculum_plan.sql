-- =========================================================
-- 0026 — программа курса: частотность и план словаря по ступеням (20-curriculum-plan.md)
-- =========================================================
-- Решения владельца 2026-10-18: ступени 100 / 300 / 600 / 1000 / 2000 / 5000, первый выпуск — ступени 1–3,
-- списки утверждает владелец, норма литературная, диалекты — отдельный уровень.

-- ---------------------------------------------------------------- частотность
-- Частотный список по всей базе источников владельца (tools/curriculum/freq.js, загрузка —
-- tools/curriculum/load.js). По тексту леммы, а не по записи словаря: большинство частых слов ещё в очереди
-- редактора, а план должен показывать и их — это заодно очередь приоритетов для редактора.
CREATE TABLE lang.word_frequency (
    lemma            text PRIMARY KEY CHECK (length(lemma) BETWEEN 1 AND 200),
    rank             int NOT NULL CHECK (rank > 0),
    score            real NOT NULL,
    occurrences      int NOT NULL,                 -- всего вхождений (с весами — в score)
    text_occurrences int NOT NULL,                 -- в связных текстах
    sources          int NOT NULL,                 -- в скольких источниках
    forms            text[] NOT NULL DEFAULT '{}', -- самые частые словоформы
    computed_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_word_frequency_rank ON lang.word_frequency(rank);

-- ---------------------------------------------------------------- план словаря
-- Слово ступени. lemma — всегда; lexeme_id / sense_id — когда слово уже есть в словаре и выбрано значение
-- («эв — дом», а не все значения «эв»). В урок слово попадёт, только когда оно утверждено и в словаре
-- (этап 4: в уроке — только утверждённые слова).
CREATE TABLE content.vocab_plan (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tier        smallint NOT NULL CHECK (tier BETWEEN 1 AND 6),
    lemma       text NOT NULL CHECK (length(lemma) BETWEEN 1 AND 200),
    lexeme_id   uuid REFERENCES lang.lexemes(id) ON DELETE SET NULL,
    sense_id    uuid,                              -- без внешнего ключа: значения сливают и удаляют (0023)
    topic       text CHECK (length(topic) <= 200),
    position    int NOT NULL DEFAULT 0,
    status      text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'removed')),
    origin      text NOT NULL DEFAULT 'frequency' CHECK (origin IN ('frequency', 'topic', 'manual')),
    note        text CHECK (length(note) <= 2000),
    created_by  uuid REFERENCES learn.users(id),
    decided_by  uuid REFERENCES learn.users(id),
    decided_at  timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (lemma)                                  -- слово — в одной ступени
);
CREATE INDEX idx_vocab_plan_tier ON content.vocab_plan(tier, status, position);

-- Утверждает и снимает утверждение только владелец (решение 2026-10-18) — второй барьер под проверкой
-- роли в API. Изменение утверждённого слова (ступень, значение) возвращает его в «предложено».
CREATE FUNCTION content.vocab_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE uid uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' AND NEW.status = 'approved'
     AND (NEW.tier, NEW.lexeme_id, NEW.sense_id) IS DISTINCT FROM (OLD.tier, OLD.lexeme_id, OLD.sense_id) THEN
    NEW.status := 'proposed';
    NEW.decided_by := NULL;
    NEW.decided_at := NULL;
  END IF;
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    uid := ops.approving_actor();
    IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') THEN
      RAISE EXCEPTION 'Список ступени утверждает только владелец' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.decided_by IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'Утверждение записывается от имени того, кто утверждает' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'approved' AND NEW.status IS DISTINCT FROM 'approved' AND NEW.status <> 'proposed' THEN
    uid := ops.approving_actor();
    IF NOT EXISTS (SELECT 1 FROM learn.users WHERE id = uid AND role = 'owner') THEN
      RAISE EXCEPTION 'Утверждённое слово убирает только владелец' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_vocab_plan_guard BEFORE INSERT OR UPDATE ON content.vocab_plan
    FOR EACH ROW EXECUTE FUNCTION content.vocab_plan_guard();

-- ---------------------------------------------------------------- права API (0008)
GRANT INSERT, UPDATE, DELETE ON content.vocab_plan TO qirim_api;
