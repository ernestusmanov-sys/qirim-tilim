"""Реестр источников Фазы 0: какой файл к какому источнику относится и какая у него роль.

Решения владельца — docs/architecture/09-owner-decisions.md: первичной считается самая поздняя
редакция; остальные регистрируются для сверки (их записи не грузятся, кроме фразеологии 2012 г. —
по решению от 2026-10-14 записи, которых нет в 2015 г., включаются со статусом needs_review).
"""

import re
from dataclasses import dataclass, field

# Внешние авторитеты, на которые ссылаются словари владельца (09-owner-decisions.md).
AUTHORITIES = {
    "И.Г.": "Исмаил Гаспринский (словарь)",
    "Б.Ч.": "Бекир Чобанзаде",
    "К.к.": "Codex Cumanicus",
}
AUTHORITY_BY_NAME = {"Исмаил Гаспринский": "И.Г.", "Бекир Чобанзаде": "Б.Ч.", "Codex Cumanicus": "К.к."}


@dataclass
class Source:
    key: str
    title: str
    kind: str
    content_type: str
    direction: str | None
    languages: list
    imported_languages: list
    author: str | None = "С. М. Усеинов"
    redistribution_allowed: bool = True      # 09-owner-decisions.md, вопрос 5
    notes: str | None = None
    # 0013/0014: роль и права. Права на архив С. М. Усеинова есть (решения 5, 13 и 2026-10-16).
    source_role: str = "primary"
    rights_status: str = "granted"


SOURCES = [
    Source("rus_krt", "Русско-крымскотатарский словарь", "owner_dictionary", "general_dictionary",
           "ru_to_kt", ["ru", "kt"], ["ru", "kt"]),
    Source("krt_rus", "Крымскотатарско-русско-украинский словарь", "owner_dictionary", "general_dictionary",
           "multilingual", ["kt", "ru", "uk"], ["kt", "ru"],
           notes="Основная редакция — «КРУ Лемара в печать от Эрнеса» (2017–2018); статьи, которых в ней нет,"
                 " — из «КРУ Лемара в печать» (needs_review). Украинская часть не импортируется."),
    Source("terminology", "Терминологический словарь", "owner_dictionary", "terminology",
           "ru_to_kt", ["ru", "kt"], ["ru", "kt"],
           notes="Корректор — Дилявер (ответ владельца 2026-10-15). Папка «ТЕРМИНОЛОГИЧЕСКИЙ ОТ ДИЛЯВЕРА» на ноутбуке (2014): а, б, в, с–я отредактированы."
                 " Прежняя папка в «Мои документы» (черновик С–Я) — для сверки."),
    Source("phraseology", "Крымскотатарско-русский фразеологический словарь", "owner_dictionary", "phraseology",
           "kt_to_ru", ["kt", "ru", "uk"], ["kt", "ru"]),
    Source("lessons", "Сейран оджанынъ дерслери (газета «Маариф ишлери»)", "owner_periodical", "lessons",
           None, ["kt", "ru"], ["kt", "ru"]),
    Source("speech", "Культура крымскотатарской речи (Нутукъ медениети)",
           "owner_textbook", "speech_culture", None, ["kt", "ru"], ["kt", "ru"]),
    Source("etiquette", "Этикет крымских татар. Эдепнаме", "owner_textbook", "etiquette",
           None, ["ru", "kt"], ["ru", "kt"], author="М. А. Хайруддинов, С. М. Усеинов",
           notes="Основная — 4-е изд. 2016 г. (текст распознан со скана); выдержки 2015 г. — для сверки."),
    Source("thematic", "Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты (2011)", "owner_dictionary", "thematic",
           "ru_to_kt", ["ru", "kt"], ["ru", "kt"], author="С. М. Усеинов, Э. У. Бекиров",
           notes="Последний вариант — «Тематич сл посл вар / Cловарь» (49 тем, 2010–2011), найден при повторном"
                 " обзоре архива 2026-10-16; «Вступ. Темат сл.» — только вступление."),
    # Новые словари (решение владельца 2026-10-16, 16-archive-rescan.md, раздел 2).
    Source("orthoepic", "Орфоэпический словарь крымскотатарского языка", "owner_dictionary", "orthoepic",
           "kt_to_kt", ["kt", "ru"], ["kt", "ru"], author="С. М. Усеинов, Д. С. Усеинов",
           notes="Редакция 2014 г. («От Дилявера — всё вычитано»): слово, ударение, произношение по слогам,"
                 " латиница, русское пояснение."),
    Source("speech_units", "Крымскотатарско-русский словарь готовых речевых единиц, не относящихся к фразеологизмам",
           "owner_dictionary", "speech_units", "kt_to_ru", ["kt", "ru"], ["kt", "ru"], notes="2017 г."),
    Source("math", "«Математика» фени боюнджа къырымтатарджа-русча лугъат", "owner_dictionary", "terminology",
           "kt_to_ru", ["kt", "ru"], ["kt", "ru"], notes="2016 г."),
    Source("economics", "Словарь экономических терминов", "owner_dictionary", "terminology", "ru_to_kt",
           ["ru", "kt"], ["ru", "kt"], author="М. К. Сохтаев, Р. А. Абдуллаев, С. М. Усеинов, М. Р. Ваниева",
           notes="2008 г."),
    Source("religion", "Религиозные слова, связанные с мусульманским вероучением", "owner_dictionary", "terminology",
           "kt_to_ru", ["kt", "ru"], ["kt", "ru"], notes="2008 г., «Малая энциклопедия»."),
    Source("names", "5318 крымскотатарских имён", "owner_dictionary", "onomastics", "none", ["kt"], ["kt"],
           notes="2017 г.; мужские и женские имена."),
    Source("oikonyms", "Словарь ойконимов Крыма", "owner_dictionary", "onomastics", "other", ["ru", "kt"], ["ru", "kt"],
           author="И. Белянский, С. М. Усеинов", notes="2010 г.; названия населённых пунктов, варианты, этимология."),
    Source("lugat_db", "dictionary.db (Lügat)", "secondary_db", "general_dictionary", "multilingual",
           ["kt", "ru"], [], author=None, redistribution_allowed=False, source_role="secondary",
           notes="Вторичный источник, только для сверки полноты разбора (09-owner-decisions.md)."),
]


def library_source(stem, book, kind):
    """Книга библиотеки (пособие или тексты) — отдельный источник: в библиотеке у материала видно его книгу."""
    return Source("lib:" + stem, book, "owner_textbook", "textbook" if kind == "textbook" else "reading", None,
                  ["kt", "ru"], ["kt", "ru"], notes="Библиотека (решение владельца 2026-10-16): не готовые уроки.")


@dataclass
class FileRule:
    """Как классифицировать сконвертированный файл (по группе конвертации и имени .docx)."""
    source: str
    role: str                 # primary | comparison | not_imported
    covers: str | None = None
    parsed: list = field(default_factory=list)   # пути разобранных JSON относительно phase0/parsed
    notes: str | None = None


# Рус.-крт.: основная с 2026-10-16 — редакция 2015–2018 (09-owner-decisions.md). З, И, К — из «перераб».
RUS_KRT_PRIMARY = {("rus-krt-2015-perer", "Зз - в печать.docx"): "З", ("rus-krt-2015-perer", "И и Й й.docx"): "И, Й",
                   ("rus-krt-2015-perer", "К к.docx"): "К"}
RUS_KRT_2015_COMPARISON = {"З з.docx", "И и Й й.docx"}      # в «3 тома» — ранние, в «перераб» есть новее
LESSONS_PRIMARY = {"Уроки 1-48.docx": "уроки 1–48", "Уроки 49-60.docx": "уроки 49–60",
                   "Уроки 61-100.docx": "уроки 61–100", "Урок 101.docx": "урок 101", "Урок 102.docx": "урок 102"}


GLOSSARIES = {"Реч. единицы.docx": "speech_units", "Математика боюнджа къырымтатарджа-русча лугъат.docx": "math",
              "Сл. экон терм..docx": "economics", "Религ. тармины.docx": "religion", "5318 имён кр. тат.docx": "names",
              "Ойконимы Крыма_Усеинов_6.docx": "oikonyms"}
# Ранние редакции книг библиотеки → основная (по имени .docx без расширения), см. tools/phase0/parse_library.py.
LIBRARY_EARLIER = {"Бала. шиирлер-1.docx": "Бала шиирлери - 3", "Бала. шиирлер - 2.docx": "Бала шиирлери - 3",
                   "Самоучитель,75 ур..docx": "Самоучителькрт. языка-2"}


def classify(group, docx_name):
    stem = docx_name[:-5]
    if group == "rus-krt":
        if docx_name.startswith("Предисл"):
            return FileRule("rus_krt", "not_imported", notes="Предисловие")
        return FileRule("rus_krt", "comparison", notes="Редакция 2008–2014 гг., для сверки (основная — 2015–2018)")
    if group in ("rus-krt-2015", "rus-krt-2015-perer"):
        if docx_name.startswith("Втупление"):
            return FileRule("rus_krt", "not_imported", notes="Вступление")
        letter = ", ".join(dict.fromkeys(re.sub(r"\s*-.*$", "", stem).upper().split()))   # «Е е Ё ё» → «Е, Ё»
        if (group, docx_name) in RUS_KRT_PRIMARY or (group == "rus-krt-2015" and docx_name not in RUS_KRT_2015_COMPARISON):
            return FileRule("rus_krt", "primary", RUS_KRT_PRIMARY.get((group, docx_name), letter),
                            [f"rus-krt/2015/{stem}.json"])
        return FileRule("rus_krt", "comparison", letter, notes="Ранний вариант буквы в редакции 2015 г.")
    if group == "krt-rus-ukr-2017":           # «КРУ Лемара в печать от Эрнеса» — основная (2026-10-16)
        return FileRule("krt_rus", "primary", stem.split(" - ")[-1].rstrip("+"), [f"krt-rus/2017/{stem}.json"])
    if group == "krt-rus-ukr-2017-prev":      # «КРУ Лемара в печать» — предыдущая редакция 2017 г.
        return FileRule("krt_rus", "comparison", stem.split(" - ")[-1].rstrip("+"), [f"krt-rus/2017-prev/{stem}.json"],
                        notes="Записи грузятся только те, заглавий которых нет в основной, — needs_review"
                              " (решение 2026-10-16: «чего не хватает — взять из предыдущей версии»)")
    if group == "krt-rus-ukr":
        return FileRule("krt_rus", "comparison", stem, notes="Редакция 2012 г., для сверки")
    if group == "terminology-2014":           # ноутбук, 2014 г. — основная с 2026-10-16
        return FileRule("terminology", "primary", stem.upper(), [f"terminology/{stem}.json"])
    if group == "terminology":
        return FileRule("terminology", "comparison", stem.upper(),
                        notes="«Мои документы», 2013–2014: С «селекция» — Я — черновик; для сверки")
    if group == "phraseology":
        if docx_name.startswith("рус-крт-укр"):
            return FileRule("phraseology", "comparison", "редакция 2012, часть " + stem[-1],
                            [f"phraseology/2012/{stem}.json"],
                            notes="Записи грузятся; отсутствующие в 2015 г. — needs_review (решение 2026-10-14)")
        return FileRule("phraseology", "comparison", "редакция 2012, зеркальный порядок колонок",
                        notes="Только для сверки, записи не грузятся")
    if group == "lessons-1-99":
        if docx_name in LESSONS_PRIMARY:
            return FileRule("lessons", "primary", LESSONS_PRIMARY[docx_name], [f"lessons/{stem}.json"])
        if docx_name.startswith("Урок"):
            return FileRule("lessons", "comparison", notes="Отдельный файл урока 2011–2015 (в сводном 2018 г. без украинских разделов)")
        if docx_name == "Фраз сл копия.docx":
            return FileRule("phraseology", "comparison", "редакция 2015-05", ["phraseology/фраз-сл-2015.json"],
                            notes="Грузятся только записи, которых нет в основной (2015-07), — needs_review")
        if docx_name.startswith("Козюме ве ... + Крт.-рус"):
            return FileRule("phraseology", "comparison", "редакция 2015-04 (промежуточная)", notes="Только для сверки")
        if docx_name.startswith("Козюме ве къулагъыма"):
            return FileRule("speech", "comparison", "редакция 2015-05",
                            notes="Основная — книга 2015-08; отсюда — разделы приложений, которых в ней нет")
        if docx_name.startswith("Козюме ве ...+ Приложения"):
            return FileRule("speech", "comparison", "приложения, редакция 2015-04",
                            notes="Разделы, которых нет в основной редакции, грузятся с пометкой (appendices.json)")
        if docx_name.startswith("Вытяжка"):
            return FileRule("etiquette", "comparison", "выдержки 2015", notes="Основная — книга 2016 г.")
        if docx_name.startswith("Вступ"):
            return FileRule("thematic", "not_imported", notes="Только вступление")
        return None                                   # «Объявление в 2 газеты» — не учебный материал
    if group == "speech-2015":                # ноутбук, 2015 — основные редакции с 2026-10-16
        if docx_name == "Культура речи.docx":
            return FileRule("speech", "primary", "книга 2015-08: ошибки и приложения",
                            ["speech-culture/errors.json", "speech-culture/appendices.json"])
        if docx_name.startswith("Фрзеол. сл. (отдельн. книга)"):
            return FileRule("phraseology", "primary", "«отдельная книга», 2015-07", ["phraseology/фраз-сл-2015-07.json"])
        if docx_name.startswith("Фраз. сл. для пособия"):
            return FileRule("phraseology", "comparison", "вариант для пособия, 2015-06", notes="Только для сверки")
        return FileRule("speech", "not_imported", notes="Начало книги / список тем")
    if group == "etiquette-2016":
        return FileRule("etiquette", "primary", "книга целиком, 4-е изд. (OCR)", ["speech-culture/etiquette.json"])
    if group == "orthoepic":
        if docx_name.startswith("Вступление"):
            return FileRule("orthoepic", "primary", "вступление: нормы произношения, таблицы форм",
                            ["orthoepic/front-matter.json"])
        return FileRule("orthoepic", "primary", stem, [f"orthoepic/{stem}.json"])
    if group == "thematic":
        return FileRule("thematic", "primary", stem, [f"thematic/{stem}.json"])
    if group == "dictionaries-new":
        key = GLOSSARIES.get(docx_name)
        if key is None:
            return FileRule("math", "not_imported", notes="Отчёт с образцом словаря; полный словарь — 2016 г.")
        return FileRule(key, "primary", None, [f"glossaries/{key}.json"])
    if group == "library-new":
        if docx_name in LIBRARY_EARLIER:
            return FileRule("lib:" + LIBRARY_EARLIER[docx_name], "comparison", notes="Ранняя редакция той же книги")
        return FileRule("lib:" + stem, "primary", None, [f"library/{stem}.json"])
    if group == "seyran-dersleri":
        if docx_name.startswith("Seyran"):
            return FileRule("lessons", "comparison", "уроки 1–42, редакция 2010",
                            notes="Латинская версия — источник латиницы, не правило транслитерации")
        return FileRule("lessons", "not_imported", notes="Не разобран")
    return None
