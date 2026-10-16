# import-worker

Python-сервис импорта (07-repo-infra.md). Сейчас умеет две вещи: применять миграции и загружать
результаты Фазы 0 в зону источников `src.*`. Канонический словарь `lang.*` он не трогает — туда
записи попадают только решением редактора.

## Установка

```
py -3.14 -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
```

База — переменная `DATABASE_URL` (по умолчанию значение из `infra/.env.example`:
`postgres://qirim:qirim_dev_only@localhost:5432/qirim_tilim`). Нужен PostgreSQL ≥ 13 с
расширением `pg_trgm` (его создаёт `0001`; на управляемых базах его может потребоваться включить
от имени суперпользователя).

## Команды

```
python -m qirim_import.migrate            # применить db/migrations по порядку (учёт в public.schema_migrations)
python -m qirim_import.migrate --status   # что применено, что ожидает

python -m qirim_import.load_phase0 --root "D:\новая темка"           # загрузить phase0/parsed в src.*
python -m qirim_import.load_phase0 --root "D:\новая темка" --reset   # то же, очистив src.* (только разработка)

python -m qirim_import.proposals          # собрать очередь редактора (src.review_groups); решённые группы не трогает
python -m qirim_import.proposals --dry-run   # только посчитать уровни и замечания

python -m qirim_import.report             # сводка по источникам, статусам и замечаниям
python -m qirim_import.report --search агъыз   # где встречается слово во всех основных редакциях

python -m pytest
```

`--root` — папка владельца: архив исходников, `phase0/docx/conversion-report.json` и
`phase0/parsed/` (результат парсеров из `tools/phase0/`: `convert_sources.py`, затем `parse_rus_krt.py`,
`parse_krt_rus.py`, `parse_terminology.py`, `parse_phraseology.py`, `parse_phraseology_2015.py`, `parse_lessons.py`,
`parse_speech_culture.py`, `parse_orthoepic.py`, `parse_thematic.py`, `parse_glossaries.py`, `parse_library.py`). Сами исходники и результаты разбора в
репозиторий не входят.
