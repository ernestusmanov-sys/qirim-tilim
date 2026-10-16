"""Реестр источников Фазы 0: какой файл к какому источнику относится и какая у него роль.

Решения владельца — docs/architecture/09-owner-decisions.md: первичной считается самая поздняя
редакция; остальные регистрируются для сверки (их записи не грузятся, кроме фразеологии 2012 г. —
по решению от 2026-10-14 записи, которых нет в 2015 г., включаются со статусом needs_review).
"""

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


SOURCES = [
    Source("rus_krt", "Русско-крымскотатарский словарь", "owner_dictionary", "general_dictionary",
           "ru_to_kt", ["ru", "kt"], ["ru", "kt"]),
    Source("krt_rus", "Крымскотатарско-русско-украинский словарь", "owner_dictionary", "general_dictionary",
           "multilingual", ["kt", "ru", "uk"], ["kt", "ru"],
           notes="Основная редакция — «КРУ Лемара в печать от Эрнеса» (2017–2018); статьи, которых в ней нет,"
                 " — из «КРУ Лемара в печать» (needs_review). Украинская часть не импортируется."),
    Source("terminology", "Терминологический словарь", "owner_dictionary", "terminology",
           "ru_to_kt", ["ru", "kt"], ["ru", "kt"], author=None,
           notes="Папка «ТЕРМИНОЛОГИЧЕСКИЙ ОТ ДИЛЯВЕРА»; С «селекция» — Я — черновик (needs_review)."),
    Source("phraseology", "Крымскотатарско-русский фразеологический словарь", "owner_dictionary", "phraseology",
           "kt_to_ru", ["kt", "ru", "uk"], ["kt", "ru"]),
    Source("lessons", "Сейран оджанынъ дерслери (газета «Маариф ишлери»)", "owner_periodical", "lessons",
           None, ["kt", "ru"], ["kt", "ru"]),
    Source("speech", "Къулагъыма ве козюме чалынгъан янълышлар (Культура крымскотатарской речи)",
           "owner_textbook", "speech_culture", None, ["kt", "ru"], ["kt", "ru"]),
    Source("etiquette", "Этикет крымских татар (выдержки)", "owner_textbook", "etiquette",
           None, ["ru", "kt"], ["ru", "kt"]),
    Source("thematic", "Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты (2011)", "owner_dictionary", "thematic",
           "ru_to_kt", ["ru", "kt"], [], author="С. М. Усеинов, Э. У. Бекиров",
           notes="В архиве только титул и вступление; статей нет (вопрос владельцу, 2026-10-14)."),
    Source("lugat_db", "dictionary.db (Lügat)", "secondary_db", "general_dictionary", "multilingual",
           ["kt", "ru"], [], author=None, redistribution_allowed=False,
           notes="Вторичный источник, только для сверки полноты разбора (09-owner-decisions.md)."),
]


@dataclass
class FileRule:
    """Как классифицировать сконвертированный файл (по группе конвертации и имени .docx)."""
    source: str
    role: str                 # primary | comparison | not_imported
    covers: str | None = None
    parsed: list = field(default_factory=list)   # пути разобранных JSON относительно phase0/parsed
    notes: str | None = None


RUS_KRT_PRIMARY = {"А.docx": "А", "Б.docx": "Б", "В.docx": "В", "Г.docx": "Г", "Д.docx": "Д",
                   "2 том (ЕЁЖЗИЙ).docx": "Е–Й", "буква К.docx": "К", "буквы ЛМНОП.docx": "Л–П",
                   "буквы РСТУФХЦЧШЩЭЮЯ.docx": "Р–Я"}
LESSONS_PRIMARY = {"Уроки 1-48.docx": "уроки 1–48", "Уроки 49-60.docx": "уроки 49–60",
                   "Уроки 61-100.docx": "уроки 61–100", "Урок 101.docx": "урок 101", "Урок 102.docx": "урок 102"}


def classify(group, docx_name):
    stem = docx_name[:-5]
    if group == "rus-krt":
        if docx_name in RUS_KRT_PRIMARY:
            return FileRule("rus_krt", "primary", RUS_KRT_PRIMARY[docx_name], [f"rus-krt/{stem}.json"])
        if docx_name.startswith("Предисл"):
            return FileRule("rus_krt", "not_imported", notes="Предисловие")
        return FileRule("rus_krt", "comparison", notes="Более ранняя редакция тома 1")
    if group == "krt-rus-ukr-2017":           # «КРУ Лемара в печать от Эрнеса» — основная (2026-10-16)
        return FileRule("krt_rus", "primary", stem.split(" - ")[-1].rstrip("+"), [f"krt-rus/2017/{stem}.json"])
    if group == "krt-rus-ukr-2017-prev":      # «КРУ Лемара в печать» — предыдущая редакция 2017 г.
        return FileRule("krt_rus", "comparison", stem.split(" - ")[-1].rstrip("+"), [f"krt-rus/2017-prev/{stem}.json"],
                        notes="Записи грузятся только те, заглавий которых нет в основной, — needs_review"
                              " (решение 2026-10-16: «чего не хватает — взять из предыдущей версии»)")
    if group == "krt-rus-ukr":
        return FileRule("krt_rus", "comparison", stem, notes="Редакция 2012 г., для сверки")
    if group == "terminology":
        return FileRule("terminology", "primary", stem.upper(), [f"terminology/{stem}.json"])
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
            return FileRule("phraseology", "primary", "редакция 2015-05", ["phraseology/фраз-сл-2015.json"])
        if docx_name.startswith("Козюме ве ... + Крт.-рус"):
            return FileRule("phraseology", "comparison", "редакция 2015-04 (промежуточная)", notes="Только для сверки")
        if docx_name.startswith("Козюме ве къулагъыма"):
            return FileRule("speech", "primary", "ошибки и приложения",
                            ["speech-culture/errors.json", "speech-culture/appendices.json"])
        if docx_name.startswith("Козюме ве ...+ Приложения"):
            return FileRule("speech", "primary", "4 раздела приложений, которых нет в основной редакции",
                            notes="Пункты грузятся вместе с основной редакцией (appendices.json)")
        if docx_name.startswith("Вытяжка"):
            return FileRule("etiquette", "primary", "выдержки", ["speech-culture/etiquette.json"])
        if docx_name.startswith("Вступ"):
            return FileRule("thematic", "not_imported", notes="Только вступление")
        return None                                   # «Объявление в 2 газеты» — не учебный материал
    if group == "seyran-dersleri":
        if docx_name.startswith("Seyran"):
            return FileRule("lessons", "comparison", "уроки 1–42, редакция 2010",
                            notes="Латинская версия — источник латиницы, не правило транслитерации")
        return FileRule("lessons", "not_imported", notes="Не разобран")
    return None
