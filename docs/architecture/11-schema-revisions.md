# Пересмотр схемы БД по итогам Фазы 0

Статус: **утверждено владельцем 2026-10-14** (`09-owner-decisions.md`, раздел 41 ТЗ —
«адаптировать схему под словари»). Дальнейшие правки — отдельными миграциями `0003` и далее
(см. `12-import-stage1.md`).

Файлы:
- `db/migrations/0002_phase0_revisions.sql` — все изменения отдельной миграцией
  поверх `0001`, чтобы было видно, что поменялось и почему;
- `db/migrations/0001_init.sql` — одна правка (п. 0 ниже), копия в
  `docs/architecture/01-schema.sql` синхронизирована.

## 0. Ошибка в 0001

`0001` создавала индексы `gin_trgm_ops`, но не включала расширение `pg_trgm`.
На чистой базе файл не применялся. В начало `0001` добавлено
`CREATE EXTENSION IF NOT EXISTS pg_trgm` и комментарий о требованиях:
PostgreSQL ≥ 13 (`gen_random_uuid()` встроен) и contrib-расширение `pg_trgm`.

## 1. Находки Фазы 0 → изменения

| Находка (10-phase0-findings.md) | Изменение |
|---|---|
| У словаря несколько редакций: первичная самая поздняя, остальные для сверки | `src.source_files`: `edition_date`, `edition_role` (primary / comparison / secondary / not_imported), `covers`, `original_name`, `archive_path`; `derived_from_id` — .docx, сконвертированный из .doc |
| Источники трёхъязычные, украинский не импортируется | `src.sources`: `languages`, `imported_languages`; `direction` += multilingual |
| Кроме словарей есть газетные уроки и пособия по культуре речи | `src.sources.kind` += owner_textbook, owner_periodical; `content_type` (general_dictionary, phraseology, terminology, thematic, lessons, speech_culture, etiquette) |
| И.Г., Б.Ч., К.к. — ссылки на внешние авторитеты, а не пометы | `src.sources.kind` += external_authority, `short_code`; `lang.attestations.attestation_kind` = direct / cited_authority; `src.lexeme_candidates.attribution_source_id`; `lang.lexeme_variants.attribution_source_id` |
| dictionary.db (Lügat) — только сверка | `src.sources.kind` += secondary_db |
| Единица источника — не только статья: строка фразеологии, блок урока, пример ошибки, пункт приложения, раздел этикета | `src.source_entries.entry_kind`, `location`, `section` |
| Парсер даёт полный разбор, замечания (→ needs_review) и пометки (не влияют на статус); дословные повторы помечаются, не схлопываются | `src.source_entries.parsed`, `parse_notes`, `duplicate_of_id`; `parse_status` += duplicate; `src.import_batches.parser`, `parser_version`, `summary` |
| В крт.-рус. направлении переводы русские, `kt_text_raw` неприменим | `src.entry_senses.kt_text_raw` теперь может быть NULL; + `target_language`, `translations_raw`, `refs`, `examples`, `attested_in` |
| Во фразах несколько ударений, варианты «(я да X)» внутри кандидата | `src.lexeme_candidates`: `stress_positions int[]`, `alternatives`, `language`, `candidate_kind` (`stress_position` оставлен, помечен устаревшим) |
| Фразеологизм, пословица, речевая формула, термин устроены как слово: единица ↔ значения ↔ переводы | `lang.lexemes.lexeme_kind` (word, compound, idiom, proverb, saying, speech_formula, term). **Отдельных таблиц под фразеологию не заводим** |
| Омонимы (аба¹), аффикс-справка «(-чы)», ударение в многословной единице | `lang.lexemes`: `homonym_index`, `grammar_note`, `stress_positions`; уникальность (язык, лемма, вид, омоним) |
| «(я да X)» — 1 872, «(шиведе: X)», «(лакъ. X)», «(диал. X)», «(X - И.Г.)» | новая `lang.lexeme_variants` (alternative, dialect, colloquial, vernacular, archaic, spelling + атрибуция) |
| Фразеологизм внутри статьи слова (`<>`) принадлежит этому слову; отсылки см., ср., ант., «отриц. от», «понуд. от» | новая `lang.lexeme_relations` (phrase_of, see, compare, synonym, antonym, derived_from, same_as + `relation_raw`) |
| Вопрос управления «кому, на что» (714 фраз), толкования в скобках по-русски и по-крымскотатарски | `lang.senses`: `government_ru`, `government_kt`, `gloss_kt`; `lang.translations.gloss` |
| Инвентарь помет собран, но владелец проработает его позже | `lang.sense_labels` (связь с контролируемым `lang.labels`) + временно `lang.senses.labels_raw`; `lang.labels.kind` += usage |
| Ударение размечено и в русских переводах фразеологии | `lang.translations.stress_positions`, `lang.sentences.stress_positions` |
| Примеры приходят из словарей и уроков | `lang.sentences.review_status` |
| Тематические словарики уроков («Осюмликлернинъ ады», «Анатомия терминлери») — двуязычные группы | `lang.categories`: `name_kt`, `origin`, `source_entry_id`, `review_status` |
| 550 примеров «ошибка → правильно + пояснение» (пособие по культуре речи) | новая `lang.usage_errors`: знание о языке, из него строятся упражнения «найди ошибку» |
| Тексты уроков: проза, стихи, песни, сказки; латиница уроков 1–42 (2010) как источник | `content.texts`: `text_kind`, `language`, `author`, `body_latin_verification`, `source_entry_id`, `review_status`; `content.dialogues`: `source_entry_id`, `review_status` |

## 2. Проверка

Проверено на PostgreSQL 16 (встроенная сборка `pgserver` во временном окружении):

1. `0001` + `0002` применяются к чистой базе: 54 таблицы (src 7, lang 22,
   content 12, learn 9, ops 4).
   **Не проверено:** в этой сборке нет contrib-расширения `pg_trgm`, поэтому две
   строки с trgm-индексами из `0001` и само расширение для прогона были вырезаны.
   Их синтаксис стандартный, но проверить их надо на полноценном Postgres при
   развёртывании по `infra/docker-compose.yml`.
2. Пробная загрузка реальных записей Фазы 0 прошла:
   - фразеологизм 2015 г. «агълатмагъанджа токътамамакъ» — `lexeme_kind = idiom`,
     диалектный вариант «джылатмагъанше», вопрос «кого», перевод «доводить
     (довести) до слёз кого»;
   - статья крт.-рус. «агъузлукъ» со свидетельством «К.к.» — две записи в
     `attestations`: direct (словарь владельца) и cited_authority (Codex Cumanicus);
   - ошибка «Ярдым косьтердинъиз» → «Ярдым эттинъиз» — `lang.usage_errors`;
   - стихотворение из урока 61 — `content.texts`, `text_kind = poem`.
3. Ограничения отклоняют неизвестный `lexeme_kind`, неизвестный `variant_kind`,
   `attestation` сразу на два объекта, связь единицы с самой собой, повтор леммы
   без индекса омонима и неизвестный `parse_status`.

## 3. Решения, которые нужно подтвердить владельцу

1. **Одна модель для слов и устойчивых выражений** (`lexeme_kind`), без отдельной
   таблицы фразеологии. Плюс: SRS, поиск, упражнения и словарные карточки
   работают одинаково. Минус: поиск «только слова» требует фильтра.
2. **Ошибки употребления — в `lang`**, а не в `content`: это знание о языке.
   Упражнения из них лежат в `content.exercises`.
3. **Уникальность леммы** — (язык, лемма, вид единицы, номер омонима). Две
   разные единицы с одинаковой записью требуют номера омонима. Если владелец
   хочет допускать дубли до решения редактора, ограничение надо ослабить.
4. **Пометы**: пока владелец не утвердил список сокращений, они хранятся сырыми
   (`labels_raw`). После утверждения — перенос в `lang.sense_labels`.
5. **Триггер-барьер для AI** (набросок в конце `0001`) нужно вешать и на новые
   таблицы: `lexeme_variants`, `lexeme_relations`, `usage_errors`, `sentences`,
   `categories`, `content.texts`, `content.dialogues`. Сам механизм
   (`app.actor_type`) решается вместе с API.

## 4. Что схема пока не покрывает (сознательно)

- Морфологический разбор (`lang.morphemes`, `form_morphs`) — без изменений,
  заполняется позже.
- Правила транслитерации — не данные из источников (раздел 10 ТЗ).
- Тематический словарь 2011 г. — в архиве только вступление, вопрос владельцу.
