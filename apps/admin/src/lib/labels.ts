import type {
  AnswerKind, ExerciseOutcome, ExerciseType, BlockType, ConflictRule, GroupStatus, JournalAction, LessonStatus, LexemeKind, LexemeStatus, Resolution, RightsStatus, SourceCode, SourceRole, StaffRole, Tier,
} from "./types";

/** Уровни очереди (13-stage2-plan.md). В API — латиница, на экране — буквы из плана. */
export const TIERS: Array<{ code: Tier; letter: string; label: string }> = [
  { code: "A", letter: "А", label: "заглавное слово КР, подтверждено другими" },
  { code: "B", letter: "Б", label: "заглавное слово КР, только в нём" },
  { code: "F", letter: "Ф", label: "фразеологизмы" },
  { code: "C", letter: "В", label: "нет в КР, есть в 2+ источниках" },
  { code: "D", letter: "Г", label: "слово только в одном источнике" },
  { code: "E", letter: "Д", label: "описательный перевод в одном источнике" },
];

export const tierLetter = (t: Tier) => TIERS.find((x) => x.code === t)?.letter ?? t;

/** Пакетом подтверждаются только чистые группы этих уровней (решение владельца 2026-10-14). */
export const BATCH_TIERS: Tier[] = ["A", "B", "F"];

export const SOURCES: Array<{ code: SourceCode; short: string; name: string }> = [
  { code: "KR", short: "КР", name: "Крымскотатарско-русский" },
  { code: "RK", short: "РК", name: "Русско-крымскотатарский" },
  { code: "TS", short: "ТС", name: "Терминологический" },
  { code: "FS", short: "ФС", name: "Фразеологический (2015)" },
  { code: "UR", short: "УР", name: "Уроки" },
  { code: "SC", short: "КР-П", name: "Культура речи" },
  { code: "ET", short: "ЭТ", name: "Этикет" },
];

export const sourceShort = (c: SourceCode) => SOURCES.find((s) => s.code === c)?.short ?? c;

export const STATUSES: Array<{ code: GroupStatus; label: string }> = [
  { code: "pending", label: "Ждут решения" },
  { code: "postponed", label: "Отложенные" },
  { code: "decided", label: "Решённые" },
  { code: "rejected", label: "Отклонённые" },
  { code: "translation_only", label: "Только переводы (Д)" },
];

export const statusLabel = (s: GroupStatus) => STATUSES.find((x) => x.code === s)?.label ?? s;

/** Замечания генератора предложений (13-stage2-plan.md, «Замечания»). */
const ISSUES: Record<string, string> = {
  no_skeleton: "Нет статьи в КР — значения собирает редактор",
  source_needs_review: "Запись источника помечена «проверить»",
  unmapped_attestations: "Есть неразложенные свидетельства",
  no_senses: "Статья КР — только отсылка «см.»",
  homonyms: "Омонимы — решение по каждому",
  duplicate_sense: "Возможный повтор значений",
  several_phraseology_entries: "Несколько записей фразеологизма",
  label_ukrainian: "Украинский текст в пометах — убрать перед решением",
  long_label: "Помета длиннее 60 символов (толкование в пометах)",
  translation_ukrainian: "Украинские буквы в переводе — проверить",
};

export const issueLabel = (code: string) => ISSUES[code] ?? code;

const KINDS: Record<LexemeKind, string> = {
  word: "слово",
  compound: "составное слово",
  idiom: "фразеологизм",
  proverb: "пословица",
  saying: "поговорка",
  speech_formula: "речевая формула",
  term: "термин",
};

export const kindLabel = (k: LexemeKind) => KINDS[k] ?? k;

const ROLES: Record<StaffRole, string> = {
  owner: "владелец",
  editor: "редактор",
  reviewer: "проверяющий",
  author: "автор",
  analyst: "аналитик",
  support: "поддержка",
};

export const roleLabel = (r: StaffRole) => ROLES[r] ?? r;

/** Кто может принимать решения (REVIEW_DECIDE в apps/api/src/auth/roles.ts). Сервер проверяет сам. */
export const canDecide = (r: StaffRole | undefined) => r === "owner" || r === "editor" || r === "reviewer";

/** Буквы фильтра: двухбуквенные звуки отдельно (API различает «к» и «къ»). */
export const LETTERS = "а б в г гъ д дж е ё ж з и й к къ л м н нъ о п р с т у ф х ц ч ш щ ы э ю я".split(" ");

export const formatNumber = (n: number) => n.toLocaleString("ru-RU");

/** Статусы слова (раздел 7 ТЗ) — как в макете этапа 3. */
export const LEXEME_STATUSES: Array<{ code: Exclude<LexemeStatus, "draft">; label: string; hint: string }> = [
  { code: "imported", label: "Импортировано", hint: "ждут проверяющего" },
  { code: "needs_review", label: "Требует проверки", hint: "вернули редактору" },
  { code: "verified", label: "Проверено", hint: "ждут владельца" },
  { code: "approved", label: "Утверждено", hint: "видны ученику" },
];

export const lexemeStatusLabel = (s: LexemeStatus) =>
  LEXEME_STATUSES.find((x) => x.code === s)?.label ?? (s === "draft" ? "Черновик" : s);

export const REVIEW_ACTIONS: Record<string, string> = { verify: "Проверено", return: "Возвращено", approve: "Утверждено", edit: "Правка" };

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ---------------------------------------------------------------- «Расхождения»

export const RULES: Array<{ code: ConflictRule; label: string; hint: string }> = [
  { code: "unattached", label: "Не привязано", hint: "свидетельство источника не отнесено к значению" },
  { code: "duplicate", label: "Повтор перевода", hint: "один перевод в двух значениях" },
  { code: "changed", label: "Перевод изменён", hint: "не совпадает ни с одним источником" },
  { code: "label", label: "Разные пометы", hint: "у источника есть помета, у значения — нет" },
];
export const ruleLabel = (r: ConflictRule | null) => (r ? RULES.find((x) => x.code === r)?.label ?? r : "Вручную");

/** Варианты решения: ТЗ, раздел 6 — и свои там, где вариант ТЗ к правилу не подходит. */
export const RESOLUTIONS: Record<Resolution, { label: string; hint: string }> = {
  primary: { label: "Основной", hint: "главный перевод значения" },
  extra: { label: "Дополнительный", hint: "показывать после основного" },
  accepted: { label: "Допустимый", hint: "верно, но не главный" },
  archaic: { label: "Устаревший", hint: "перевод с пометой «уст.»" },
  dialect: { label: "Диалектный", hint: "перевод с пометой «диал.»" },
  needs_check: { label: "Требует проверки", hint: "оставить открытым, нужен знаток" },
  rejected: { label: "Не включать", hint: "в слово не переносится, остаётся в источнике" },
  keep_a: { label: "Оставить в одном значении", hint: "из других значений перевод уйдёт" },
  keep_both: { label: "Оставить везде", hint: "повтор законный" },
  add_label: { label: "Принять помету", hint: "помета источника переходит к значению" },
  keep_label: { label: "Без пометы", hint: "оставить значение как есть" },
  gone: { label: "Исчезло после правки", hint: "условия больше нет" },
};

// ---------------------------------------------------------------- «Источники»

export const SOURCE_ROLES: Record<SourceRole, string> = { primary: "основной", secondary: "для сверки", external: "внешний" };
export const RIGHTS: Record<RightsStatus, string> = {
  granted: "есть", public_domain: "общественное достояние", not_needed: "не нужны — не копируется", unknown: "не выяснено",
};
export const EDITION_ROLES: Record<string, string> = {
  primary: "основная", comparison: "сверочная", secondary: "сверочная", not_imported: "не загружена",
};
export const PARSE_STATUSES: Record<string, string> = { auto_parsed: "разобрано", needs_review: "проверить", duplicate: "дубль" };

// ---------------------------------------------------------------- «Журнал решений»

export const JOURNAL_ACTIONS: Record<JournalAction, string> = {
  created: "Создано", merged: "Объединено", postponed: "Отложено", rejected: "Отклонено",
  verified: "Проверено", returned: "Возвращено", approved: "Утверждено", edited: "Правка",
  conflict: "Расхождение", source: "Сведения об источнике",
  lesson_submitted: "Урок на проверку", lesson_reviewed: "Урок проверен", lesson_returned: "Урок возвращён", release_published: "Релиз опубликован",
};
export const PERIODS: Array<{ code: string; label: string }> = [
  { code: "today", label: "За сегодня" }, { code: "week", label: "За неделю" }, { code: "month", label: "За месяц" }, { code: "all", label: "За всё время" },
];

// ---------------------------------------------------------------- «Курс»

export const LESSON_STATUSES: Record<LessonStatus, { label: string; pill: string }> = {
  draft: { label: "Черновик", pill: "st-draft" },
  in_review: { label: "На проверке", pill: "st-needs_review" },
  reviewed: { label: "Проверено", pill: "st-verified" },
};

// ---------------------------------------------------------------- «Конструктор урока»

export const BLOCKS: Array<{ type: BlockType; label: string; later?: string }> = [
  { type: "text", label: "Текст" },
  { type: "rule", label: "Правило" },
  { type: "word_card", label: "Карточка слова" },
  { type: "example", label: "Примеры" },
  { type: "table", label: "Таблица" },
  { type: "dialogue", label: "Диалог" },
  { type: "reading", label: "Чтение" },
  { type: "image", label: "Изображение", later: "файл — на шаге «Медиа»" },
  { type: "video", label: "Видео", later: "файл — на шаге «Медиа»" },
  { type: "audio", label: "Аудио", later: "записей пока нет (решение владельца)" },
  { type: "exercise", label: "Упражнение" },
  { type: "test", label: "Тест", later: "этап 6" },
  { type: "review", label: "Повторение", later: "этап 6 — повторение по SRS" },
];
export const blockLabel = (t: BlockType) => BLOCKS.find((b) => b.type === t)?.label ?? t;

// ---------------------------------------------------------------- упражнения (этап 5)

export const EXERCISE_TYPES: Array<{ type: ExerciseType; label: string; group: "Словарь" | "Грамматика" | "Чтение" | "Перевод" | "Письмо"; hint: string }> = [
  { type: "choose_translation", label: "Выбрать перевод", group: "Словарь", hint: "Слово и варианты — из словаря" },
  { type: "choose_word", label: "Выбрать слово по картинке", group: "Словарь", hint: "Картинка — из «Медиа»" },
  { type: "match", label: "Сопоставить", group: "Словарь", hint: "Пары слово — перевод из словаря" },
  { type: "type_answer", label: "Ввести перевод", group: "Словарь", hint: "Принимаемые ответы — из словаря и свои" },
  { type: "assemble", label: "Собрать слово", group: "Словарь", hint: "Из букв или слогов" },
  { type: "find_error", label: "Найти ошибку", group: "Словарь", hint: "Например, из «Культуры речи»" },
  { type: "choose_form", label: "Выбрать форму / окончание", group: "Грамматика", hint: "Предложение с пропуском и варианты" },
  { type: "transform", label: "Изменить форму", group: "Грамматика", hint: "Исходная форма → нужная" },
  { type: "fill_blanks", label: "Заполнить пропуски", group: "Грамматика", hint: "Текст с пропусками ___" },
  { type: "reading_question", label: "Вопрос к тексту", group: "Чтение", hint: "Текст — блок «Чтение» урока или свой" },
  { type: "translate", label: "Перевести предложение", group: "Перевод", hint: "Принимаемые переводы задаёт автор" },
  { type: "free_response", label: "Свободный ответ", group: "Письмо", hint: "Без автопроверки" },
];
export const exerciseLabel = (t: ExerciseType) => EXERCISE_TYPES.find((x) => x.type === t)?.label ?? t;
export const ANSWER_KINDS: Array<{ kind: AnswerKind; label: string }> = [
  { kind: "primary", label: "основной" },
  { kind: "accepted", label: "допустимый" },
  { kind: "extra", label: "дополнительный" },
  { kind: "rejected", label: "недопустимый" },
];
export const OUTCOMES: Record<ExerciseOutcome, string> = {
  primary: "Верно", accepted: "Верно (допустимый вариант)", typo_tolerant: "Засчитано, но с опечаткой", wrong_form: "Не та форма слова",
  rejected: "Неверно", empty: "Нет ответа", partial: "Частично верно", submitted: "Ответ сохранён",
};

// ---------------------------------------------------------------- «Библиотека»

export const LIBRARY_TYPES: Record<string, string> = {
  prose: "проза", poem: "стихи", dialogue: "диалог", phraseology: "фразеологизмы", proverbs: "пословицы",
  vocabulary: "словарик", pair_list: "пары КТ–РУ", corrections: "разбор ошибок", exercise: "упражнение", text: "текст",
  error: "ошибка → правильно", appendix: "приложение",
};
export const INSERT_AS: Record<string, string> = { example: "как примеры", table: "как таблицу", dialogue: "как диалог", reading: "как текст для чтения", find_error: "как упражнение «найди ошибку»" };
export const MATERIAL_SHORT: Record<string, string> = { lessons: "УР", speech_errors: "КР-П", speech_appendix: "КР-П", etiquette: "ЭТ", textbooks: "ПОС", reading: "ТЕКСТ" };

// ---------------------------------------------------------------- «Медиа»

export const MEDIA_KINDS: Record<string, string> = { image: "изображение", video: "видео", audio: "аудио" };
export const MEDIA_ORIGINS: Record<string, string> = { web: "из сети", generated: "сгенерировано", own: "своё" };
export const LICENSES: Record<string, string> = { cc0: "CC0", cc_by: "CC BY", cc_by_sa: "CC BY-SA", none: "не указана" };
