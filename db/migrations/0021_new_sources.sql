-- =========================================================
-- 0021 — новые источники по повторному обзору архива (решения владельца 2026-10-16)
-- =========================================================
-- 16-archive-rescan.md, 09-owner-decisions.md: добавляются орфоэпический словарь, тематический
-- (вид уже был), словарь речевых единиц, имена и ойконимы, математический, экономический и
-- религиозные термины; в библиотеку — пособия, самоучитель, стихи и сказки С. М. Усеинова.

ALTER TABLE src.sources DROP CONSTRAINT sources_content_type_check;
ALTER TABLE src.sources ADD CONSTRAINT sources_content_type_check
    CHECK (content_type IN ('general_dictionary','phraseology','terminology','thematic',
                            'lessons','speech_culture','etiquette',
                            'orthoepic',        -- произношение и ударение: слово, транскрипция, латиница
                            'speech_units',     -- готовые речевые единицы, не относящиеся к фразеологизмам
                            'onomastics',       -- личные имена, названия населённых пунктов
                            'textbook',         -- пособия, самоучитель, программы — библиотека
                            'reading',          -- стихи, сказки, тексты — библиотека
                            'other'));

ALTER TABLE src.source_entries DROP CONSTRAINT source_entries_entry_kind_check;
ALTER TABLE src.source_entries ADD CONSTRAINT source_entries_entry_kind_check
    CHECK (entry_kind IN ('dictionary_entry','phraseology_entry','lesson_block','error_example',
                          'appendix_item','etiquette_section','front_matter',
                          'orthoepic_entry',    -- статья орфоэпического словаря (parsed: транскрипция, латиница)
                          'textbook_section',   -- раздел пособия (библиотека)
                          'reading_text'));     -- стихотворение, сказка, текст (библиотека)
