-- =========================================================
-- 0036 — номер задания в ответе ученика — текст, не uuid (ошибка, найдена 2026-11-05)
-- =========================================================
-- С 0.3.0 телефон сам собирает задания мини-урока, и их номер — «урок:p0:new:слово» (apps/mobile
-- lib/engine.ts), а не id упражнения из админки. learn.review_events.exercise_id был uuid (0023):
-- вставка падала, /sync/push отвечал «rejected», телефон удалял отклонённое — ответы, SRS и XP
-- учеников не доходили до сервера. Внешнего ключа у столбца нет (0023: упражнение могут удалить).
ALTER TABLE learn.review_events
    ALTER COLUMN exercise_id TYPE text USING exercise_id::text,
    ADD CONSTRAINT review_events_exercise_id_len CHECK (length(exercise_id) <= 100);
