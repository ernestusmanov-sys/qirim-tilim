-- =========================================================
-- 0014 — сведения об источниках по ответу владельца 2026-10-15 (09-owner-decisions.md, этап 4, п. 13)
-- =========================================================
-- «Все права есть. Автор всех словарей — Сейран оджа; Дилявер — корректор.»
-- 0013 оставила терминологический словарь и dictionary.db с правами «не выяснено» (автор не указан).

UPDATE src.sources
   SET author = 'С. М. Усеинов', rights_status = 'granted',
       license_note = coalesce(license_note, 'Права есть — ответ владельца 2026-10-15'),
       notes = concat_ws(E'\n', nullif(notes, ''), 'Корректор — Дилявер (ответ владельца 2026-10-15)'),
       legal_updated_at = now()
 WHERE title = 'Терминологический словарь';

UPDATE src.sources
   SET rights_status = 'granted',
       license_note = coalesce(license_note, 'Права есть — ответ владельца 2026-10-15'),
       legal_updated_at = now()
 WHERE title = 'dictionary.db (Lügat)';

-- История правки (раздел 32 ТЗ): то же, что пишет экран «Источники», но от импорта — без сотрудника.
INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
SELECT 'src.sources', s.id,
       coalesce((SELECT max(version) FROM ops.revisions r WHERE r.entity_table = 'src.sources' AND r.entity_id = s.id), 0) + 1,
       'import', NULL, jsonb_build_object('rights_status', 'unknown'),
       jsonb_build_object('rights_status', 'granted', 'author', s.author, 'note', 'миграция 0014 — ответ владельца 2026-10-15')
  FROM src.sources s WHERE s.title IN ('Терминологический словарь', 'dictionary.db (Lügat)');
