# Qırım Tilim — типы упражнений: конфиги и проверка ответов (черновик v0)

Дополняет `content.exercises.config` (jsonb) из `qirim-tilim-schema-v0.sql`.
Каждый тип — отдельная JSON Schema; конфиг валидируется по ней при сохранении
в `/admin/exercises`. Список типов взят из раздела 18 исходного ТЗ.

## Общий конверт

Все типы имеют такие поля верхнего уровня, дальше — `type`-специфичные:

```json
{
  "prompt": { "text": "...", "audio_id": "uuid|null" },
  "target": { "lexeme_id": "uuid|null", "sense_id": "uuid|null", "word_form_id": "uuid|null" }
}
```

`target` — не для отображения, а для связи упражнения с SRS-элементом
(`learn.user_items`), чтобы правильный/неправильный ответ обновлял память
именно по этому слову или форме, а не по упражнению в целом.

---

## Словарь

### `vocab_choose_translation` (выбрать перевод)
```json
{
  "direction": "ru_to_kt | kt_to_ru",
  "correct_translation_id": "uuid",
  "distractor_translation_ids": ["uuid", "uuid", "uuid"]
}
```
Дистракторы должны быть той же части речи и, желательно, той же тематической
категории — иначе задание решается методом исключения, а не знанием слова.

### `vocab_choose_word` (выбрать слово по картинке/аудио)
```json
{ "media": "image_id | audio_id", "correct_lexeme_id": "uuid", "distractor_lexeme_ids": ["uuid","uuid","uuid"] }
```

### `vocab_match` (сопоставить)
```json
{ "pairs": [{ "ru": "uuid_translation", "kt": "uuid_translation" }], "min_pairs": 4 }
```

### `vocab_type_answer` (ввести ответ)
```json
{ "direction": "ru_to_kt | kt_to_ru", "expected_word_form_id": "uuid" }
```
Проверка идёт не по `expected_word_form_id.form_cyrillic` напрямую, а по
`content.answer_rules`, см. ниже.

### `vocab_assemble` (собрать слово из букв/слогов)
```json
{ "target_word_form_id": "uuid", "unit": "letter | syllable", "shuffled_units": ["а","б","в"] }
```

### `vocab_find_error` (найти ошибку)
```json
{ "sentence_id": "uuid", "error_token_position": 2, "distractor_positions": [0,1,3] }
```

## Грамматика

### `grammar_choose_ending`
```json
{ "stem": "китап", "correct_ending": "ны", "distractor_endings": ["ни","гъа","дан"], "grammar_topic_id": "uuid" }
```

### `grammar_choose_case`
```json
{ "sentence_id": "uuid", "target_token_position": 3, "correct_case": "accusative", "distractor_cases": ["dative","locative"] }
```

### `grammar_choose_form`
```json
{ "lexeme_id": "uuid", "required_features": {"tense":"past","person":3,"number":"sg"}, "correct_word_form_id": "uuid", "distractor_word_form_ids": ["uuid","uuid"] }
```

### `grammar_transform` (изменить форму слова)
```json
{ "source_word_form_id": "uuid", "target_features": {"number":"pl"}, "expected_word_form_id": "uuid" }
```

### `grammar_place_in_sentence`
```json
{ "sentence_template": "Мен базар{}бардым.", "word_form_id": "uuid_к_вставке", "correct_slot": 0, "distractor_slots": [1,2] }
```

## Чтение

### `reading_comprehension`
```json
{ "text_id": "uuid", "question": "...", "correct_answer_id": "uuid", "distractor_answer_ids": ["uuid","uuid"] }
```

### `reading_find_info` (найти информацию в тексте)
```json
{ "text_id": "uuid", "question": "...", "correct_span": {"start":40,"end":58} }
```
Проверка: клик/выделение внутри `correct_span` ± допуск в символах.

## Аудирование

### `listening_choose`
```json
{ "audio_id": "uuid", "correct_option_id": "uuid_translation_or_lexeme", "distractor_option_ids": ["uuid","uuid","uuid"] }
```

### `listening_type` (написать услышанное)
```json
{ "audio_id": "uuid", "expected_sentence_id": "uuid" }
```
Проверка по `answer_rules`, построенным из `lang.sentences` + допустимых
орфографических вариантов (не только из `word_forms`, т.к. это предложение).

## Перевод

### `translate_ru_kt` / `translate_kt_ru`
```json
{ "source_sentence_id": "uuid", "expected_target_sentence_ids": ["uuid","uuid"] }
```
Несколько допустимых целевых предложений — разные порядки слов/синонимы
считаются равноценными, если так решил редактор при разрешении конфликта
(раздел 6 ТЗ).

## Письмо

### `writing_free_response`
```json
{ "prompt_text": "...", "min_length": 20, "rubric_note": "для ручной или AI-проверки, не авто" }
```
Единственный тип без автоматической проверки правильности — только
логирование ответа для рецензента/AI-ассистента с последующим review.

### `writing_fill_blanks`
```json
{ "text_with_blanks": "Мен ... кетем.", "blanks": [{ "position": 0, "expected_word_form_id": "uuid" }] }
```

---

## Проверка ответа (`content.answer_rules` + пайплайн)

Правило раздела 19 ТЗ: сравнение не «строка == строка». Пайплайн:

1. **Нормализация:** Unicode NFC, схлопывание пробелов, приведение
   пунктуации (ё/е решается настройкой словаря, не хардкодом).
2. **Регистр:** приведение с учётом турецкой/крымскотатарской латиницы —
   `İ/i` и `I/ı` не сворачиваются обычным `toLowerCase()`, нужна отдельная
   функция при `script_mode` = latin.
3. **Точное совпадение** с `answer_rules` где `match_kind = exact`.
4. **Совпадение по нормализованной форме** (`match_kind = normalized`) —
   сюда попадают все `accepted`-варианты из `lang.translations`/`word_forms`.
5. **Regex/шаблон** (`match_kind = regex`) — для гибких случаев вроде
   сжатых вариантов словаря («яп(тыр)макъ» → «япмакъ» и «яптырмакъ» как два
   отдельных `accepted`-правила, сгенерированных при разборе, не regex
   времени ответа).
6. **Допуск на опечатку:** расстояние Дамерау–Левенштейна ≤ 1 от любого
   `accepted`-варианта → результат `typo_tolerant`, засчитывается как верный,
   но помечается иначе в `review_events` (не путать «не знает» с «опечатался»
   для аналитики раздела 39 ТЗ).
7. **Известная, но не та форма:** если ответ совпадает с каким-то ДРУГИМ
   `word_forms` той же лексемы (например, другой падеж) — результат
   `wrong_form`, а не `wrong`; подсказка формируется из различия `features`.
8. Всё, что не совпало ни на одном шаге → `rejected`.

`ExerciseResult.matched_rule` в API-контракте (`qirim-tilim-api-v0.yaml`)
уже несёт эти статусы (`primary | accepted | typo_tolerant | rejected`) —
`wrong_form` стоит добавить туда отдельным значением при реализации.

## Не решено, нужно подтверждение владельца

- Считать ли `typo_tolerant` полностью верным ответом для XP/SRS, или
  штрафовать частично (влияет на честность прогресса).
- Список символов, которые нормализация должна схлопывать (дефисы,
  апострофы для латиницы) — зависит от полного набора словарей, не только
  образца «а.docx».
